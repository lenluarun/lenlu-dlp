"""Offline tests. No GitHub credentials, workflow calls or release artifacts."""
import contextlib
import copy
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import attach_release as ar
import release_assets as policy

TAG = "v" + json.loads(Path("package.json").read_text())["version"]
SHA = "1" * 40
ARGS = TAG, SHA, 23, 456
GROUPS = policy.GROUPS


def digest(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


class FakeHub:
    def __init__(self, root):
        self.release = dict(id=12, name="LENLU DLP " + TAG, tag_name=TAG, draft=False,
                            prerelease=False, immutable=False, assets=[])
        self.tag = dict(ref="refs/tags/" + TAG, object=dict(type="commit", sha=SHA))
        self.latest = self.release
        self.workflow = dict(id=65, path=policy.WORKFLOW)
        repo = dict(full_name=policy.REPO, id=456)
        self.run = dict(id=23, run_attempt=2, head_branch=TAG, head_sha=SHA, head_commit=dict(id=SHA),
                        repository=repo, head_repository=repo.copy(), workflow_id=65, path=policy.WORKFLOW,
                        status="completed", conclusion="success", event="push")
        self.jobs = [dict(name=name, status="completed", conclusion="success", run_id=23, run_attempt=2,
                          head_sha=SHA, head_branch=TAG,
                          steps=[dict(name=s, status="completed", conclusion="success") for s in steps])
                     for name, steps in ar.REQUIRED.items()]
        self.artifacts, self.zips, self.reads, self.writes = [], {}, [], []
        self.groups = {}
        for i, group in enumerate(GROUPS, 1):
            members = {name: ("fixture-" + name).encode() for name in policy.filenames(TAG, group)}
            for name, data in members.items():
                (root / name).write_bytes(data)
            proof = policy.record(group, TAG, SHA, 23, 2, root)
            members[policy.PROOF] = json.dumps(proof, sort_keys=True).encode()
            self.groups[group] = members
            self.bundle(group, i)

    def bundle(self, group, number):
        raw = io.BytesIO()
        with zipfile.ZipFile(raw, "w") as z:
            for name, data in self.groups[group].items():
                z.writestr(name, data)
        body = self.zips[number] = raw.getvalue()
        run = dict(id=23, head_sha=SHA, head_branch=TAG, repository_id=456, head_repository_id=456)
        self.artifacts = [a for a in self.artifacts if a["id"] != number]
        self.artifacts.append(dict(name="Lenlu-DLP-" + group, id=number, expired=False, digest=digest(body),
                                   size_in_bytes=len(body), workflow_run=run))

    def api(self, path, destination=None):
        if destination:
            index = int(path.split("/")[-2])
            self.reads.append(index)
            destination.write(self.zips[index])
            return
        objects = {
            "releases/latest": self.latest, "releases/12": self.release, "git/ref/tags/" + TAG: self.tag,
            "actions/workflows/packages.yml": self.workflow, "actions/runs/23": self.run,
            "actions/runs/23/attempts/2/jobs?per_page=100": dict(total_count=len(self.jobs), jobs=self.jobs),
            "actions/runs/23/artifacts?per_page=100": dict(total_count=len(self.artifacts), artifacts=self.artifacts)
        }
        return copy.deepcopy(objects[path])

    def upload(self, release_id, path):
        assert release_id == self.release["id"]
        assert path.name not in [a["name"] for a in self.release["assets"]]
        self.writes.append(path.name)
        item = dict(name=path.name, id=100 + len(self.writes), state="uploaded", **policy.file_info(path))
        self.release["assets"].append(item)
        return item


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(contextlib.redirect_stdout(io.StringIO()))
        self.enterContext(patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": ""}))
        # Only 4.6.1 allowed a partial draft. Keep the historical fixture
        # separate from tests for the current full release.
        if self._testMethodName in (
            "test_review_bundle_cannot_mix_build_attempts_or_modify_a_draft",
            "test_only_verified_desktops_and_matching_checksums_in_incomplete_draft",
            "test_read_only_review_never_reads_a_private_draft_and_binds_inventory",
        ):
            self.enterContext(patch.multiple(sys.modules[__name__], TAG="v4.6.1", ARGS=("v4.6.1", *ARGS[1:])))
        self.hub = FakeHub(self.root)

    def process(self, approval=None, *, draft_id=None):
        folder = Path(tempfile.mkdtemp(dir=self.root))
        with patch.object(ar, "check_source") as check:
            result = ar.process(self.hub, folder, *ARGS, SHA, approved=approval, draft_id=draft_id)
            check.assert_called_once_with(TAG, SHA, SHA)
            return result

    def draft(self):
        self.hub.latest = dict(id=9, name="LENLU DLP v4.6.0", tag_name="v4.6.0", draft=False,
                               prerelease=False, assets=[])
        self.hub.release.update(draft=True, target_commitish=SHA, published_at=None)

    def test_only_exact_platform_release_can_precede_a_full_draft(self):
        self.draft()
        self.hub.latest = json.loads(Path("scripts/previous-channel.json").read_text())
        self.hub.latest["assets"].reverse()
        self.process(draft_id=12)
        self.hub.latest["assets"][0]["digest"] = digest(b"changed")
        with self.assertRaises(policy.Blocked):
            self.process(draft_id=12)
        self.assertEqual(self.hub.writes, [])

    def test_signed_classic_step_is_mandatory(self):
        step = next(step for job in self.hub.jobs for step in job["steps"]
                    if step["name"] == "Sign Windows Classic application and setup")
        step["conclusion"] = "skipped"
        with self.assertRaises(policy.Blocked):
            self.process()
        self.assertEqual(self.hub.writes, [])

    def withhold(self, group):
        mobile = group == "Android"
        name = "Android / standalone" if mobile else "Rust / " + group
        platform = "Android" if mobile else "macOS"
        job = next(job for job in self.hub.jobs if job["name"] == name)
        for step in job["steps"]:
            if step["name"] == ar.STAGE or step["name"].startswith(("Sign ", "Upload ")):
                step["conclusion"] = "skipped"
        review = ("Compile and shrink the release variant without distributing it" if mobile
                  else "Build Linux or review desktop")
        for step in (f"Check {platform} signing inputs", review, f"Withhold {platform} without signing inputs"):
            job["steps"].append(dict(name=step, status="completed", conclusion="success"))
        self.hub.artifacts.remove(next(a for a in self.hub.artifacts if a["name"] == "Lenlu-DLP-" + group))
        return job

    def test_review_bundle_cannot_mix_build_attempts_or_modify_a_draft(self):
        import review_build
        self.draft()
        for group in ("macOS-arm64", "macOS-x64"):
            self.withhold(group)
        names = sorted(name for group in ("Android", "Windows-x64", "Linux-x64")
                       for name in policy.filenames(TAG, group))
        text = "".join(policy.file_info(self.root / n)["digest"][7:] + "  " + n + "\n" for n in names)
        pin = dict(tag=TAG, source=SHA, run=23, attempt=2, draft=12, checksums=digest(text.encode()))
        def review():
            with patch.object(review_build, "check_source"), patch.object(Path, "read_text", return_value='{"version":"4.6.1"}'):
                return review_build.collect(self.hub.api, Path(tempfile.mkdtemp(dir=self.root)), pin, SHA, 456)
        self.assertEqual(set(review()), set(names) | {policy.SUMS})
        with patch.dict(pin, attempt=1):
            self.assertRaisesRegex(ar.Blocked, "attempt", review)
        with patch.dict(pin, checksums=digest(b"another build")):
            self.assertRaisesRegex(ar.Blocked, "Different package bytes", review)
        self.withhold("Android")
        self.assertRaisesRegex(ar.Blocked, "signing status", review)
        self.assertEqual(self.hub.writes, [])

    def test_only_verified_desktops_and_matching_checksums_in_incomplete_draft(self):
        self.draft()
        for group in ("macOS-arm64", "macOS-x64", "Android"):
            self.withhold(group)
        self.process(self.process(draft_id=12), draft_id=12)
        names = policy.filenames(TAG, "Linux-x64") + policy.filenames(TAG, "Windows-x64")
        self.assertEqual(self.hub.writes, names + [policy.SUMS])
        self.assertEqual(self.hub.reads, [1, 2, 1, 2])
        sums = "".join(policy.file_info(self.root / name)["digest"][7:] + "  " + name + "\n" for name in names)
        self.assertEqual(self.hub.release["assets"][-1]["digest"], digest(sums.encode()))
        self.assertTrue(self.hub.release["draft"])
        self.assertRaises(ar.Blocked, ar.validate_jobs, self.hub.jobs, 23, 2, TAG, SHA)

    def test_withheld_requires_explicit_successful_review_and_no_release_artifact(self):
        self.draft()
        artifact = self.hub.artifacts[-1]
        job = self.withhold("Android")
        for step in job["steps"]:
            with patch.dict(step, conclusion="failure"):
                self.assertRaises(ar.Blocked, self.process, draft_id=12)
        self.hub.artifacts.append(artifact)
        self.assertRaises(ar.Blocked, self.process, draft_id=12)
        self.assertFalse(self.hub.reads)
        self.assertFalse(self.hub.writes)

    def test_draft_isolated_from_stable_and_candidates_preserved(self):
        self.draft()
        previous = copy.deepcopy(self.hub.latest)
        name = policy.filenames(TAG, "Android")[0]
        existing = dict(id=34, name=name, state="uploaded", **policy.file_info(self.root / name))
        self.hub.release["assets"].append(existing.copy())
        plan = self.process(draft_id=12)
        self.assertFalse(self.hub.writes)
        self.process(plan, draft_id=12)
        self.assertTrue(self.hub.release["draft"])
        self.assertEqual(self.hub.latest, previous)
        self.assertNotIn(name, self.hub.writes)
        self.assertEqual(self.hub.release["assets"][0], existing)
        self.assertEqual(self.hub.writes[-1], policy.SUMS)
        self.process(self.process(draft_id=12), draft_id=12)
        self.assertEqual(len(self.hub.writes), 10)
        self.assertRaises(ar.Blocked, self.process, plan)
        subprocess.run(["node", "--input-type=module", "-e",
                        "import {verifyDraft} from './scripts/release.mjs';"
                        "import fs from 'node:fs';verifyDraft(JSON.parse(fs.readFileSync(0)))"],
                       input=json.dumps(self.hub.release), text=True, check=True)

    def test_read_only_review_never_reads_a_private_draft_and_binds_inventory(self):
        self.draft()
        for group in ("Android", "macOS-x64", "macOS-arm64"):
            self.withhold(group)
        def readonly(path, destination=None):
            self.assertFalse(path.startswith("releases/"))
            return self.hub.api(path, destination)
        def folder():
            return Path(tempfile.mkdtemp(dir=self.root))
        with patch.object(ar, "check_source"):
            review = ar.verify_packages(readonly, folder(), *ARGS, SHA, 12)
            other = ar.verify_packages(readonly, folder(), *ARGS, SHA, 88)
            self.assertNotEqual(review, other)
            self.assertRaisesRegex(ar.Blocked, "differ from the read-only review",
                                   ar.process, self.hub, folder(), *ARGS, SHA, draft_id=12,
                                   reviewed_packages=other)
            plan = ar.process(self.hub, folder(), *ARGS, SHA, draft_id=12, reviewed_packages=review)
            self.assertFalse(self.hub.writes)
            with patch.dict(self.hub.release, draft=False):
                self.assertRaises(ar.Blocked, ar.process, self.hub, folder(), *ARGS, SHA,
                                  draft_id=12, reviewed_packages=review)
            with patch.dict(self.hub.artifacts[0], id=45), patch.dict(self.hub.zips, {45: self.hub.zips[1]}):
                self.assertRaisesRegex(ar.Blocked, "differ from the read-only review",
                                       ar.process, self.hub, folder(), *ARGS, SHA,
                                       draft_id=12, reviewed_packages=review)
            self.assertFalse(self.hub.writes)
            ar.process(self.hub, folder(), *ARGS, SHA, plan, draft_id=12)
            self.assertEqual(len(self.hub.writes), 5)
            self.assertEqual(self.hub.writes[-1], policy.SUMS)

    def test_draft_refuses_published_mismatched_or_superseded_candidate(self):
        self.draft()
        for changes in [dict(id=19), dict(draft=False), dict(prerelease=True), dict(immutable=True),
                        dict(published_at="yesterday"), dict(target_commitish="b"*40), dict(tag_name="v4.6.0")]:
            with patch.dict(self.hub.release, changes):
                self.assertRaises(ar.Blocked, self.process, draft_id=12)
        for changes in [dict(id=12), dict(tag_name=TAG), dict(tag_name="v99.0.0"), dict(draft=True)]:
            with patch.dict(self.hub.latest, changes):
                self.assertRaises(ar.Blocked, self.process, draft_id=12)
        self.hub.release["target_commitish"] = "main"
        self.hub.tag["object"]["sha"] = "0"*40
        self.assertRaises(ar.Blocked, self.process, draft_id=12)
        self.assertFalse(self.hub.reads)
        self.assertFalse(self.hub.writes)

    def test_publication_during_staging_halts_all_further_writes(self):
        self.draft()
        upload = self.hub.upload
        def concurrent_publish(rid, path):
            result = upload(rid, path)
            self.hub.release.update(draft=False, published_at="now")
            return result
        self.hub.upload = concurrent_publish
        self.assertRaises(ar.Blocked, self.process, self.process(draft_id=12), draft_id=12)
        self.assertEqual(len(self.hub.writes), 1)
        self.assertNotIn(policy.SUMS, self.hub.writes)

    def test_draft_verification_returns_only_a_plan_and_requires_all_signing_checks(self):
        self.draft()
        output = self.root / "result"
        env = dict(GITHUB_ACTIONS="true", GITHUB_EVENT_NAME="workflow_dispatch", GITHUB_REPOSITORY=policy.REPO,
                   GITHUB_SHA=SHA, GITHUB_WORKFLOW_SHA=SHA, GITHUB_REF="refs/heads/main",
                   GITHUB_WORKFLOW_REF=f"{policy.REPO}/.github/workflows/prepare-draft.yml@refs/heads/main",
                   GITHUB_REPOSITORY_ID="456", PACKAGE_RUN="23", SOURCE_SHA=SHA, EXPECTED_TAG=TAG,
                   RUNNER_TEMP=str(self.root), DRAFT_ID="12", GITHUB_OUTPUT=str(output))
        with patch.dict(os.environ, env, clear=True), patch.object(ar, "GitHub", return_value=self.hub), \
                patch.object(ar, "check_source"):
            for event in ("workflow_run", "push", "pull_request"):
                with patch.dict(os.environ, GITHUB_EVENT_NAME=event):
                    self.assertRaises(ar.Blocked, ar.main, "verify-packages")
            self.assertRaisesRegex(ar.Blocked, "Missing read-only", ar.main, "verify-draft")
            for job in self.hub.jobs:
                for step in job["steps"]:
                    with patch.dict(step, conclusion="skipped"):
                        self.assertRaises(ar.Blocked, ar.main, "verify-packages")
            self.assertFalse(output.exists())
            self.assertFalse(self.hub.reads)
            ar.main("verify-packages")
            os.environ["REVIEWED_PACKAGES"] = output.read_text().strip().removeprefix("plan=")
            output.unlink()
            ar.main("verify-draft")
            self.assertRegex(output.read_text(), r"^plan=[0-9a-f]{64}\n\Z")
            self.assertFalse(self.hub.writes)
            self.assertEqual(self.hub.release["assets"], [])

    def test_source_policy_and_version(self):
        package = json.dumps({"version": TAG[1:]})
        with patch.object(ar, "git", side_effect=[SHA, SHA, package, ""]):
            ar.check_source(TAG, SHA, SHA)
        for result in (["f"*40], [SHA, "a"*40], [SHA, SHA, '{"version":"1.0.0"}'],
                       [SHA, SHA, package, policy.WORKFLOW]):
            with patch.object(ar, "git", side_effect=result):
                self.assertRaises(ar.Blocked, ar.check_source, TAG, SHA, SHA)
        with patch.object(ar, "git", return_value="f"*40):
            self.assertRaises(ar.Blocked, ar.process, self.hub, self.root, *ARGS, SHA)
        self.assertFalse(self.hub.reads)

    def test_entry_point_rejects_wrong_context_and_missing_approval(self):
        env = dict(GITHUB_ACTIONS="true", GITHUB_EVENT_NAME="workflow_dispatch", GITHUB_REPOSITORY=policy.REPO,
                   GITHUB_SHA=SHA, GITHUB_WORKFLOW_SHA=SHA, GITHUB_REF="refs/heads/main",
                   GITHUB_WORKFLOW_REF=f"{policy.REPO}/.github/workflows/attach-release.yml@refs/heads/main",
                   GITHUB_REPOSITORY_ID="456", PACKAGE_RUN="23", SOURCE_SHA=SHA, EXPECTED_TAG=TAG)
        with patch.dict(os.environ, env, clear=True), patch.object(ar, "GitHub") as client:
            for field, value in [("GITHUB_REF", "refs/heads/other"), ("GITHUB_EVENT_NAME", "push"),
                                 ("GITHUB_WORKFLOW_REF", "other"), ("GITHUB_REPOSITORY", "fork/repo"),
                                 ("SOURCE_SHA", "1234567"), ("EXPECTED_TAG", "../tag"), ("PACKAGE_RUN", "x")]:
                with patch.dict(os.environ, {field: value}):
                    self.assertRaises(ar.Blocked, ar.main, "verify")
            self.assertRaisesRegex(ar.Blocked, "Missing read-only", ar.main, "attach")
            self.assertRaises(ar.Blocked, ar.main, "verify-draft")
            with patch.dict(os.environ, DRAFT_ID="12"):
                self.assertRaises(ar.Blocked, ar.main, "verify")
            os.environ["GITHUB_WORKFLOW_REF"] = f"{policy.REPO}/.github/workflows/prepare-draft.yml@refs/heads/main"
            self.assertRaises(ar.Blocked, ar.main, "attach")
            for bad in ("", "0", "01", "12/../latest", "-1"):
                with patch.dict(os.environ, DRAFT_ID=bad):
                    self.assertRaisesRegex(ar.Blocked, "numeric draft ID", ar.main, "verify-draft")
            with patch.dict(os.environ, DRAFT_ID="12"):
                self.assertRaisesRegex(ar.Blocked, "Missing read-only", ar.main, "stage-draft")
                with patch.dict(os.environ, EXPECTED_TAG="v4.6.0"):
                    self.assertRaisesRegex(ar.Blocked, "current candidate", ar.main, "verify-draft")
            client.assert_not_called()

    def test_producer_checks_runner_tag_and_exact_files(self):
        env = dict(GITHUB_EVENT_NAME="push", GITHUB_REPOSITORY=policy.REPO, GITHUB_SHA=SHA,
                   GITHUB_WORKFLOW_SHA=SHA, GITHUB_REF_NAME=TAG, GITHUB_REF="refs/tags/" + TAG,
                   GITHUB_WORKFLOW_REF=f"{policy.REPO}/{policy.WORKFLOW}@refs/tags/{TAG}",
                   RUNNER_OS="Linux", RUNNER_ARCH="X64", GITHUB_RUN_ID="23", GITHUB_RUN_ATTEMPT="2")
        with contextlib.chdir(self.root), patch.dict(os.environ, env), \
                patch.object(policy.subprocess, "check_output", return_value=SHA):
            Path("package.json").write_text(json.dumps({"version": TAG[1:]}))
            Path("dist").mkdir()
            Path("dist/Android-debug.apk").write_bytes(b"debug")
            for name in policy.filenames(TAG, "Android"):
                Path("dist", name).write_bytes(Path(name).read_bytes())
            for key, val in [("GITHUB_REF", "refs/heads/" + TAG), ("GITHUB_EVENT_NAME", "workflow_dispatch"),
                             ("GITHUB_WORKFLOW_SHA", "b"*40), ("RUNNER_ARCH", "ARM64")]:
                with patch.dict(os.environ, {key: val}):
                    self.assertRaises(ar.Blocked, policy.stage, "Android")
            policy.stage("Android")
            self.assertEqual({p.name: p.read_bytes() for p in Path("release-stage").iterdir()},
                             self.hub.groups["Android"])

    def test_only_canonical_packages_and_checksum_last_with_idempotent_retry(self):
        for name in ("Lenlu-DLP-Android-debug", "Lenlu-DLP-iOS-unsigned", "Android-consent-screen"):
            self.hub.artifacts.append(dict(name=name))
        plan = self.process()
        self.assertEqual(self.hub.writes, [])
        self.assertEqual(self.hub.reads, [1, 2, 3, 4, 5])
        self.process(plan)
        expected = sorted(n for group in GROUPS for n in policy.filenames(TAG, group))
        self.assertEqual(self.hub.writes, expected + [policy.SUMS])
        self.process(self.process())
        self.assertEqual(len(self.hub.writes), 11)
        # The independent client release validator must accept the exact produced inventory.
        subprocess.run(["node", "--input-type=module", "-e",
                        "import {verifyRelease} from './scripts/release.mjs';"
                        "import fs from 'node:fs';verifyRelease(JSON.parse(fs.readFileSync(0)))"],
                       input=json.dumps(self.hub.release), text=True, check=True)

    def test_preserve_matching_existing_asset(self):
        name = policy.filenames(TAG, "Windows-x64")[0]
        original = dict(id=19, name=name, state="uploaded", **policy.file_info(self.root / name))
        self.hub.release["assets"].append(original.copy())
        self.process(self.process())
        self.assertNotIn(name, self.hub.writes)
        self.assertEqual(self.hub.release["assets"][0], original)

    def test_wrong_release_tag_or_source(self):
        for field, value in [("draft", True), ("prerelease", True), ("immutable", True), ("id", None),
                             ("tag_name", "v4.5.2"), ("name", "wrong")]:
            with self.subTest(field=field), patch.dict(self.hub.release, {field:value}):
                self.assertRaises(ar.Blocked, self.process)
        self.hub.tag["object"]["sha"] = "b" * 40
        self.assertRaises(ar.Blocked, self.process)
        self.assertFalse(self.hub.reads)

    def test_annotated_tag_peels_only_to_expected_commit(self):
        self.hub.tag["object"] = dict(type="tag", sha="a" * 40)
        def api(path):
            if path == "git/tags/" + "a" * 40:
                return dict(sha="a" * 40, object=dict(type="commit", sha=SHA))
            return self.hub.api(path)
        self.assertEqual(ar.release_state(api, TAG, SHA)["id"], 12)
        self.assertRaises(ar.Blocked, ar.release_state, api, TAG, "c" * 40)

    def test_untrusted_or_incomplete_runs_never_read_archives(self):
        for field, value in [("workflow_id", 999), ("head_sha", "2"*40), ("head_branch", "main"),
                             ("path", ".github/workflows/other.yml"), ("event", "pull_request"),
                             ("event", "workflow_dispatch"), ("status", "in_progress"), ("conclusion", "failure"),
                             ("head_repository", dict(id=456, full_name="fork/clone"))]:
            with self.subTest(field=field), patch.dict(self.hub.run, {field:value}):
                self.assertRaises(ar.Blocked, self.process)
        for job in self.hub.jobs:
            with patch.dict(job, conclusion="skipped"):
                self.assertRaises(ar.Blocked, self.process)
            with patch.dict(job, run_attempt=1):
                self.assertRaises(ar.Blocked, self.process)
            with patch.dict(job["steps"][0], conclusion="failure"):
                self.assertRaises(ar.Blocked, self.process)
        self.hub.jobs.pop()
        self.assertRaises(ar.Blocked, self.process)
        self.assertFalse(self.hub.reads)

    def test_missing_duplicate_expired_or_foreign_artifacts(self):
        a = self.hub.artifacts[0]
        for field, value in [("id", 0), ("digest", None), ("expired", True), ("size_in_bytes", 0),
                             ("name", "Lenlu-DLP-Android-debug")]:
            with patch.dict(a, {field:value}):
                self.assertRaises(ar.Blocked, self.process)
        with patch.dict(a["workflow_run"], head_repository_id=4567):
            self.assertRaises(ar.Blocked, self.process)
        self.hub.artifacts.append(a)
        self.assertRaises(ar.Blocked, self.process)
        self.assertFalse(self.hub.reads)

    def test_archive_and_individual_file_digests_must_match(self):
        with patch.dict(self.hub.artifacts[-1], digest="sha256:" + "0"*64):
            self.assertRaises(ar.Blocked, self.process, "a"*64)
        members = self.hub.groups["Android"]
        name = policy.filenames(TAG, "Android")[0]
        members[name] += b"mismatch"
        self.hub.bundle("Android", 5)
        self.assertRaisesRegex(ar.Blocked, "record mismatch", self.process)
        self.assertFalse(self.hub.writes)

    def test_archive_rejects_noncanonical_names_links_and_old_receipts(self):
        members = self.hub.groups["Android"]
        link = zipfile.ZipInfo(policy.filenames(TAG, "Android")[0])
        link.external_attr = 0o120777 << 16
        with patch.dict(members, {link: b"wrong"}):
            del members[link.filename]
            self.hub.bundle("Android", 5)
            self.assertRaisesRegex(ar.Blocked, "Unsafe", self.process)
        for name in ("../escape", "Android-debug.apk", "/tmp/path", "Lenlu-DLP-4.0.0-Android.apk"):
            with patch.dict(members, {name:b"wrong"}):
                self.hub.bundle("Android", 5)
                self.assertRaises(ar.Blocked, self.process)
        proof = json.loads(members[policy.PROOF])
        for field, val in [("attempt", 1), ("run_id", 99), ("commit", "0"*40), ("platform", "Linux-x64")]:
            members[policy.PROOF] = json.dumps({**proof,field:val}, sort_keys=True).encode()
            self.hub.bundle("Android", 5)
            self.assertRaises(ar.Blocked, self.process)
        self.assertFalse(self.hub.writes)

    def test_release_or_run_changed_just_before_first_upload(self):
        plan = self.process()
        api = self.hub.api
        for change in ("releases/latest", "actions/runs/23"):
            calls = 0
            def changed(path, destination=None):
                nonlocal calls
                response = api(path, destination)
                if path == change:
                    calls += 1
                    if calls == 3:
                        response["id" if change == "releases/latest" else "run_attempt"] += 1
                return response
            with patch.object(self.hub, "api", changed):
                self.assertRaisesRegex(ar.Blocked, "changed during attachment", self.process, plan)
                self.assertFalse(self.hub.writes)

    def test_changed_approval_or_conflicting_existing_asset_writes_nothing(self):
        plan = self.process()
        self.assertRaises(ar.Blocked, self.process, "b"*64)
        self.hub.release["id"] += 1
        self.assertRaises(ar.Blocked, self.process, plan)
        for name in ("existing.txt", policy.SUMS, policy.filenames(TAG, "Android")[0]):
            self.hub.release["assets"] = [dict(name=name, id=88, size=1, state="uploaded", digest=digest(b"x"))]
            self.assertRaises(ar.Blocked, self.process, plan)
        self.assertFalse(self.hub.writes)

    def test_upload_failure_stops_immediately_without_checksum_or_rollback_deletes(self):
        upload = self.hub.upload
        def fail_second(rid, path):
            if self.hub.writes:
                raise ar.Blocked("HTTP 422")
            return upload(rid, path)
        self.hub.upload = fail_second
        self.assertRaises(ar.Blocked, self.process, self.process())
        self.assertEqual(len(self.hub.writes), 1)
        self.assertNotIn(policy.SUMS, self.hub.writes)
        self.assertEqual(len(self.hub.release["assets"]), 1)

    def test_wrong_server_digest_stops_before_next_upload(self):
        upload = self.hub.upload
        def corrupt(rid, path):
            return dict(upload(rid, path), digest=digest(b"unexpected"))
        self.hub.upload = corrupt
        self.assertRaisesRegex(ar.Blocked, "Conflicting", self.process, self.process())
        self.assertEqual(len(self.hub.writes), 1)
        self.assertNotIn(policy.SUMS, self.hub.writes)
