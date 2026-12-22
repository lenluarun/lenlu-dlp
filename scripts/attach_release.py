"""Actions consumer of packages.yml. All GitHub mutations are create-only asset POSTs."""
import hashlib
import http.client
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import zipfile

# -I ignores PYTHONPATH and the checkout. Import only the trusted sibling policy.
sys.path.insert(0, str(Path(__file__).resolve().parent))
from release_assets import (Blocked, GROUPS, MAX_SIZE, PROOF, REPO, SUMS, WORKFLOW,
                            file_info, filenames, record, require, version)

STAGE = "Record verified release files"
DESKTOP = ("Check release runner", "Verify source versions", "Test native desktop", "Check metadata, MP4 download and MP3 conversion",
           STAGE, "Upload desktop package")
MAC = DESKTOP + ("Sign and notarize macOS release", "Check macOS archive extraction and installed tools")
REQUIRED = {
    "Rust / Linux-x64": DESKTOP + ("Test client and release checks", "Test release attachment policy",
                                   "Check mobile and tablet layouts, navigation, queue, batch and alerts",
                                   "Build and check Linux installation packages"),
    "Rust / Windows-x64": DESKTOP + ("Build Windows installer", "Sign Windows Classic application and setup", "Verify Windows signing status",
                                    "Verify Windows installation, reinstallation and removal in a disposable profile"),
    "Rust / macOS-arm64": MAC,
    "Rust / macOS-x64": MAC,
    "Android / standalone": ("Test Android on emulator", "Sign only on version tags", STAGE,
                             "Upload signed Android package"),
    "iOS / unsigned device build": ("Build and validate unsigned iOS device archive",
                                    "Verify native agreement, rotation and safe area on iPhone and iPad"),
}
NOTES = """iOS is a required test, distributed separately through Apple. No unsigned archive is attached.
Linux is integrity-checked, without a publisher signature.
Windows v4.6.1 is explicitly unsigned and manual-install only. Other tags require a timestamped publisher signature.
Both Macs require a Developer ID Application signing identity and Apple notarization.
Android requires ANDROID_KEYSTORE_B64, ANDROID_STORE_PASSWORD, ANDROID_KEY_ALIAS,
ANDROID_KEY_PASSWORD and ANDROID_SIGNER_SHA256. Debug APKs and screenshots are excluded."""
TRUSTED_FILES = [WORKFLOW, "scripts/release_assets.py", "scripts/sign-android.sh",
                 "scripts/VerifyAndroid.java", "scripts/sign-windows.ps1", "rebuild.ps1",
                 "scripts/package-windows.ps1", "scripts/windows-classic.mjs", "installer/setup.iss",
                 "desktop/src/verify-update.ps1", "scripts/apple-release.sh", "scripts/package-macos.mjs",
                 "scripts/sign-macos.mjs", "scripts/desktop.mjs", "scripts/release.mjs",
                 "scripts/linux.sh", "scripts/test-windows.ps1", "scripts/test-bundle.mjs",
                 "scripts/test-ios.sh", "scripts/disk-image.mjs", "scripts/node-entitlements.plist"]


def positive(value):
    return type(value) is int and value > 0


def valid_sha(value):
    return isinstance(value, str) and re.fullmatch("[0-9a-f]{40}", value)


def git(*args):
    return subprocess.check_output(["git", *args], stderr=subprocess.DEVNULL, text=True).strip()


def check_source(tag, sha, trusted):
    require(valid_sha(sha) and valid_sha(trusted) and git("rev-parse", "HEAD") == trusted,
            "Expected a full source SHA and the trusted workflow checkout")
    require(git("merge-base", sha, trusted) == sha, "Source is not in the reviewed main history")
    require(json.loads(git("show", sha + ":package.json"))["version"] == version(tag),
            "Tag and source package version disagree")
    require(not git("diff", "--name-only", sha, trusted, "--", *TRUSTED_FILES),
            "Packaging or validation policy differs from reviewed main. A new trusted tag build is required")


class GitHub:
    def api(self, path, destination=None):
        # gh only receives fixed repo-relative routes. It handles the artifact CDN
        # redirect. Never print a response body, temporary URL or credential.
        result = subprocess.run(["gh", "api", "--method", "GET", f"repos/{REPO}/{path}"],
                                stdout=destination or subprocess.PIPE, stderr=subprocess.DEVNULL)
        require(result.returncode == 0, f"GitHub GET failed for {path}")
        if destination is None:
            return json.loads(result.stdout)

    def upload(self, release_id, path):
        # No redirects, retries, deletion, replacement or release creation.
        conn = http.client.HTTPSConnection("uploads.github.com", timeout=600)
        try:
            with path.open("rb") as body:
                conn.request("POST", f"/repos/{REPO}/releases/{release_id}/assets?name={path.name}",
                             body=body, headers={"Authorization": "Bearer " + os.environ["GH_TOKEN"],
                             "User-Agent": "lenlu-dlp-release", "Content-Type": "application/octet-stream",
                             "Content-Length": str(path.stat().st_size)})
                response = conn.getresponse()
                require(response.status == 201, f"Upload refused for {path.name} (HTTP {response.status})")
                return json.load(response)
        finally:
            conn.close()


def previous_version(latest):
    pin = json.loads(Path(__file__).with_name("previous-channel.json").read_text(encoding="utf-8"))
    expected = pin.pop("assets")
    if latest.get("tag_name") != pin["tag_name"]:
        return version(latest["tag_name"])
    assets = latest.get("assets", [])
    require(all(latest.get(k) == v for k, v in pin.items()) and isinstance(assets, list)
            and len(assets) == len(expected) and all(
                any(all(actual.get(k) == v for k, v in item.items()) for actual in assets)
                for item in expected), "Unrecognized predecessor inventory")
    return "4.6.2"


def release_state(api, tag, sha, draft_id=None):
    v = version(tag)
    latest = api("releases/latest")
    draft = draft_id is not None
    if draft:
        require(positive(draft_id) and latest.get("draft") is False and latest.get("prerelease") is False
                and positive(latest.get("id")) and latest["id"] != draft_id,
                "A distinct, existing draft and stable release are required")
        # The predecessor was a separate platform release. Recognize only its
        # reviewed public record here, never as a source of stable packages.
        previous = previous_version(latest)
        require(tuple(map(int, previous.split("."))) < tuple(map(int, v.split("."))),
                "Draft version must be newer than the latest stable release")
        release = api(f"releases/{draft_id}")
        # An existing tag takes precedence over GitHub's default branch placeholder.
        # Resolve it independently below, including when target_commitish is main.
        require(release.get("id") == draft_id and release.get("target_commitish") in (sha, "main")
                and "published_at" in release and release["published_at"] is None,
                "Draft ID, publication state or target differs from the reviewed candidate")
    else:
        release = latest
    require(positive(release.get("id")) and release.get("tag_name") == tag and
            release.get("name") == "LENLU DLP " + tag and release.get("draft") is draft and
            release.get("prerelease") is False and release.get("immutable") is False and
            isinstance(release.get("assets"), list), "Release is missing, changed, immutable or mismatched")
    check_tag(api, tag, sha)
    return release


def check_tag(api, tag, sha):
    v = version(tag)
    ref = api("git/ref/tags/" + tag)
    require(ref.get("ref") == "refs/tags/" + tag, "Unexpected tag ref")
    obj = ref["object"]
    for _ in range(5):
        if obj["type"] != "tag":
            break
        require(valid_sha(obj["sha"]), "Invalid annotated tag")
        annotation = api("git/tags/" + obj["sha"])
        require(annotation.get("sha") == obj["sha"], "Annotated tag object mismatch")
        obj = annotation["object"]
    require(obj["type"] == "commit" and obj["sha"] == sha and valid_sha(sha),
            f"v{v} does not resolve to the approved commit")


def validate_run(run, workflow_id, run_id, repo_id, tag, sha):
    require(positive(workflow_id) and run.get("id") == run_id and run.get("workflow_id") == workflow_id and
            run.get("path") == WORKFLOW and run.get("event") == "push" and
            run.get("head_branch") == tag and run.get("head_sha") == sha and
            run.get("head_commit", {}).get("id") == sha and positive(run.get("run_attempt")),
            "Run does not belong to the requested packaging workflow, tag push or source commit")
    for field in ("repository", "head_repository"):
        repo = run[field]
        require(repo["id"] == repo_id and repo["full_name"] == REPO, "Foreign source repository")
    require(run.get("status") == "completed" and run.get("conclusion") == "success",
            "Packaging run is incomplete or unsuccessful")


def validate_jobs(jobs, run_id, attempt, tag, sha, draft_id=None):
    # Only the v4.6.1 draft may contain a subset. A failed build, failed
    # signature, absent job or skipped test never qualifies for this path.
    withheld = set()
    missing = []
    for name, steps in REQUIRED.items():
        matches = [job for job in jobs if job["name"] == name]
        if len(matches) != 1:
            missing.append(name)
            continue
        job = matches[0]
        if (job.get("status") != "completed" or job.get("conclusion") != "success" or
                job.get("head_sha") != sha or job.get("head_branch") != tag or
                job.get("run_id") != run_id or job.get("run_attempt") != attempt):
            missing.append(name)
            continue
        group = "Android" if name == "Android / standalone" else name.removeprefix("Rust / ")
        if tag == "v4.6.1" and group == "Windows-x64":
            steps = tuple(s for s in steps if s != "Sign Windows Classic application and setup")
        if draft_id is not None and tag == "v4.6.1" and group in ("Android", "macOS-arm64", "macOS-x64"):
            mobile = group == "Android"
            platform = "Android" if mobile else "macOS"
            marker = f"Withhold {platform} without signing inputs"
            if any(s["name"] == marker and s["conclusion"] == "success" for s in job["steps"]):
                excluded = (STAGE, "Sign only on version tags", "Upload signed Android package") if mobile else (
                    STAGE, "Sign and notarize macOS release", "Upload desktop package")
                for step in excluded:
                    found = [s for s in job["steps"] if s["name"] == step]
                    require(len(found) == 1 and found[0]["status"] == "completed" and
                            found[0]["conclusion"] == "skipped", "Ambiguous signing status for " + group)
                review = ("Compile and shrink the release variant without distributing it" if mobile
                          else "Build Linux or review desktop")
                steps = tuple(s for s in steps if s not in excluded) + (
                    f"Check {platform} signing inputs", review, marker)
                withheld.add(group)
        for step in steps:
            found = [s for s in job["steps"] if s["name"] == step]
            if len(found) != 1 or found[0]["status"] != "completed" or found[0]["conclusion"] != "success":
                missing.append(f"{name} / {step}")
    require(not missing, "Missing, failed, skipped or ambiguous validation: " + ", ".join(missing))
    require(all(job["status"] == "completed" and job["conclusion"] == "success" for job in jobs),
            "An additional packaging job did not succeed")
    return withheld


def select_artifacts(artifacts, run_id, repo_id, tag, sha, withheld=()):
    selected = {}
    absent = []
    for group in GROUPS:
        matches = [a for a in artifacts if a["name"] == "Lenlu-DLP-" + group]
        if group in withheld:
            require(not matches, "Unexpected release archive for withheld platform " + group)
            continue
        if len(matches) != 1:
            absent.append(group)
            continue
        item = matches[0]
        run = item["workflow_run"]
        require(run["id"] == run_id and run["repository_id"] == repo_id and run["head_repository_id"] == repo_id and
                run["head_branch"] == tag and run["head_sha"] == sha, "Wrong artifact provenance for " + group)
        require(positive(item["id"]) and item["expired"] is False and positive(item["size_in_bytes"]) and
                item["size_in_bytes"] <= len(GROUPS[group]) * MAX_SIZE + 1024 * 1024 and
                re.fullmatch("sha256:[a-f0-9]{64}", item.get("digest") or ""),
                "Expired, oversized or unverifiable artifact for " + group)
        selected[group] = {k: item[k] for k in ("id", "size_in_bytes", "digest")}
    require(not absent, "Missing or duplicate production artifacts: " + ", ".join(absent))
    require(len({a["id"] for a in selected.values()}) == len(GROUPS) - len(withheld), "Reused archive ID")
    return selected


def inspect(api, tag, sha, run_id, repo_id, draft_id=None):
    release = release_state(api, tag, sha, draft_id)
    return release, *inspect_build(api, tag, sha, run_id, repo_id, draft_id)


def inspect_build(api, tag, sha, run_id, repo_id, draft_id):
    workflow = api("actions/workflows/packages.yml")
    require(workflow["path"] == WORKFLOW, "Wrong workflow path")
    base = f"actions/runs/{run_id}"
    run = api(base)
    attempt = run["run_attempt"]
    require(positive(attempt), "Invalid run attempt")
    jobs = api(f"{base}/attempts/{attempt}/jobs?per_page=100")
    artifacts = api(base + "/artifacts?per_page=100")
    require(jobs["total_count"] == len(jobs["jobs"]) and artifacts["total_count"] == len(artifacts["artifacts"]),
            "Incomplete or paginated Actions inventory")
    # Collect all blockers before making any archive request.
    errors = []
    def validate(check, *args):
        try:
            return check(*args)
        except Blocked as error:
            errors.append(str(error))

    validate(validate_run, run, workflow["id"], run_id, repo_id, tag, sha)
    withheld = validate(validate_jobs, jobs["jobs"], run_id, attempt, tag, sha, draft_id)
    selected = validate(select_artifacts, artifacts["artifacts"], run_id, repo_id, tag, sha, withheld or ())
    require(not errors, "\n".join(errors))
    return attempt, selected


def unpack(archive, metadata, folder, group, tag, sha, run_id, attempt):
    require(archive.stat().st_size == metadata["size_in_bytes"], "Archive size mismatch for " + group)
    with archive.open("rb") as stream:
        digest = "sha256:" + hashlib.file_digest(stream, "sha256").hexdigest()
    require(digest == metadata["digest"], "Archive digest mismatch for " + group)
    names = filenames(tag, group)
    with zipfile.ZipFile(archive) as bundle:
        require(sorted(bundle.namelist()) == sorted(names + [PROOF]), "Unexpected archive layout for " + group)
        for entry in bundle.infolist():
            require(entry.orig_filename == entry.filename and not entry.is_dir() and
                    stat.S_IFMT(entry.external_attr >> 16) in (0, stat.S_IFREG) and
                    entry.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED) and
                    not entry.flag_bits & 1 and 0 < entry.file_size <= (16384 if entry.filename == PROOF else MAX_SIZE),
                    "Unsafe or empty archive entry for " + group)
        # Never extract arbitrary paths or execute a downloaded file.
        for name in names:
            with bundle.open(name) as src, (folder / name).open("xb") as dest:
                shutil.copyfileobj(src, dest, 1024 * 1024)
            require((folder / name).stat().st_size == bundle.getinfo(name).file_size, "Truncated package")
        expected = record(group, tag, sha, run_id, attempt, folder)
        require(bundle.read(PROOF) == json.dumps(expected, sort_keys=True).encode(),
                "Package bytes or run-attempt record mismatch for " + group)
    return expected["files"]


def stage_all(api, folder, selected, tag, sha, run_id, attempt):
    files = {}
    for group, item in selected.items():
        archive = folder / "archive.zip"
        with archive.open("xb") as stream:
            api(f"actions/artifacts/{item['id']}/zip", stream)
        files.update(unpack(archive, item, folder, group, tag, sha, run_id, attempt))
        archive.unlink()
    text = "".join(f"{files[name]['digest'][7:]}  {name}\n" for name in sorted(files))
    with (folder / SUMS).open("xb") as out:
        out.write(text.encode("ascii"))
    files[SUMS] = file_info(folder / SUMS)
    return files


def present(release, files):
    # OGD accepts exactly the ten distributions and the canonical checksums.
    # Unexpected extras block attachment but are never deleted.
    existing = {}
    for item in release["assets"]:
        name = item["name"]
        require(name in files and name not in existing and positive(item["id"]) and
                item["id"] not in existing.values(), "Unexpected or duplicate existing asset. Preserving all assets")
        require(item["state"] == "uploaded" and positive(item["size"]) and item["size"] == files[name]["size"] and
                item["digest"] == files[name]["digest"], "Conflicting or incomplete existing asset: " + name)
        existing[name] = item["id"]
    return existing


def fingerprint(snapshot):
    return hashlib.sha256(json.dumps(snapshot, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def verify_packages(api, folder, tag, sha, run_id, repo_id, trusted, draft_id):
    # Reading a draft requires push access. Bind the read-only review to the
    # requested ID and build, without making any claim about private inventory.
    require(positive(draft_id), "Missing draft ID")
    args = (tag, sha, run_id, repo_id, draft_id)
    check_source(tag, sha, trusted)
    check_tag(api, tag, sha)
    attempt, selected = inspect_build(api, *args)
    files = stage_all(api, folder, selected, tag, sha, run_id, attempt)
    check_tag(api, tag, sha)
    require(inspect_build(api, *args) == (attempt, selected), "Packaging run changed during review")
    summary(f"Verified packages for {tag} at {sha}, run {run_id}, attempt {attempt}. "
            f"Draft {draft_id} inventory will be checked only if staging is authorized.")
    withheld = set(GROUPS) - set(selected)
    if withheld:
        summary("INCOMPLETE. Do not publish. Withheld " + ", ".join(sorted(withheld)))
    for name, info in sorted(files.items()):
        summary(f"Verified `{name}` ({info['size']} bytes, `{info['digest']}`)")
    return fingerprint([args, attempt, selected, files])


def process(client, folder, tag, sha, run_id, repo_id, trusted, approved=None, *, draft_id=None,
            reviewed_packages=None):
    api = client.api
    args = (tag, sha, run_id, repo_id, draft_id)
    release, attempt, selected = inspect(api, *args)
    check_source(tag, sha, trusted)
    withheld = set(GROUPS) - set(selected)
    if withheld:
        require(draft_id is not None and tag == "v4.6.1", "Incomplete production inventory")
        summary("INCOMPLETE DRAFT. Do not publish. Missing signing inputs for " + ", ".join(sorted(withheld)) +
                ". SHA256SUMS.txt covers only the staged files.")
    release_id = release["id"]
    files = stage_all(api, folder, selected, tag, sha, run_id, attempt)
    if reviewed_packages is not None:
        require(reviewed_packages == fingerprint([args, attempt, selected, files]),
                "Packages or draft ID differ from the read-only review")
    existing = present(release, files)
    plan = fingerprint([release_id, args, attempt, selected, files, existing])
    if approved is not None:
        require(approved == plan, "The verified plan changed. Start a fresh verification")
    # Bind both jobs to the same release, inventory, archive IDs, run and attempt.
    current, latest_attempt, artifacts = inspect(api, *args)
    require(current["id"] == release_id and present(current, files) == existing and
            latest_attempt == attempt and artifacts == selected, "Release or packaging run changed during verification")
    summary(f"Verified {tag} at {sha}, release {release_id}, packaging run {run_id}, attempt {attempt}. "
            f"{len(existing)} identical files preserved, {len(files)-len(existing)} missing.")
    if approved is None:
        for name, info in sorted(files.items()):
            action = "Keep" if name in existing else "Missing"
            summary(f"{action} `{name}` ({info['size']} bytes, `{info['digest']}`)")
        return plan

    for name in sorted(set(files) - {SUMS}) + [SUMS]:
        if name in existing:
            continue
        require(file_info(folder / name) == files[name], "Staged file changed: " + name)
        run = api(f"actions/runs/{run_id}")
        require(run["run_attempt"] == attempt and run["status"] == "completed" and run["conclusion"] == "success",
                "Packaging run changed during attachment")
        latest = release_state(api, tag, sha, draft_id)
        require(latest["id"] == release_id and present(latest, files) == existing,
                "Release changed during attachment. Review existing assets")
        added = client.upload(release_id, folder / name)
        require(added.get("name") == name, "Unexpected upload response")
        uploaded = present({"assets": [added]}, files)
        require(uploaded[name] not in existing.values(), "Unexpected asset ID reuse")
        existing.update(uploaded)
        summary("Attached " + name)
    final = release_state(api, tag, sha, draft_id)
    require(final["id"] == release_id and present(final, files) == existing and len(existing) == len(files),
            "Final release inventory differs from verified plan")
    summary(f"Verified {len(files)-1} distributions and SHA256SUMS.txt against GitHub metadata.")
    return plan


def summary(message):
    print(message, flush=True)
    if os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as out:
            out.write(message + "\n\n")


def main(mode):
    env = os.environ
    draft = mode in ("verify-packages", "verify-draft", "stage-draft")
    workflow = "prepare-draft.yml" if draft else "attach-release.yml"
    require((draft or mode in ("verify", "attach")) and env.get("GITHUB_ACTIONS") == "true" and
            env.get("GITHUB_EVENT_NAME") == "workflow_dispatch" and env.get("GITHUB_REPOSITORY") == REPO and
            env.get("GITHUB_REF") == "refs/heads/main" and env.get("GITHUB_WORKFLOW_SHA") == env.get("GITHUB_SHA") and
            env.get("GITHUB_WORKFLOW_REF") == f"{REPO}/.github/workflows/{workflow}@refs/heads/main",
            "Expected the trusted workflow on main")
    summary(NOTES)
    tag, sha = env["EXPECTED_TAG"], env["SOURCE_SHA"]
    version(tag)
    draft_id = None
    if draft:
        require(re.fullmatch("[1-9][0-9]{0,18}", env.get("DRAFT_ID", "")), "Expected an existing numeric draft ID")
        draft_id = int(env["DRAFT_ID"])
        require(version(tag) == json.loads(Path("package.json").read_text())["version"],
                "Draft must match the current candidate on main")
        summary(f"Draft {draft_id} only. Publication is a separate operation.")
    else:
        require(not env.get("DRAFT_ID"), "Draft requests require the draft workflow")
    require(valid_sha(sha) and re.fullmatch("[1-9][0-9]{0,18}", env["PACKAGE_RUN"]), "Invalid commit SHA or run ID")
    run_id, repo_id = int(env["PACKAGE_RUN"]), int(env["GITHUB_REPOSITORY_ID"])
    reviewed = None
    if mode == "verify-draft":
        reviewed = env.get("REVIEWED_PACKAGES", "")
        require(re.fullmatch("[a-f0-9]{64}", reviewed), "Missing read-only package review")
    approved = None
    if mode in ("attach", "stage-draft"):
        approved = env.get("VERIFIED_PLAN", "")
        require(re.fullmatch("[a-f0-9]{64}", approved), "Missing read-only verification result")
    client = GitHub()
    with tempfile.TemporaryDirectory(dir=env["RUNNER_TEMP"]) as staging:
        if mode == "verify-packages":
            plan = verify_packages(client.api, Path(staging), tag, sha, run_id, repo_id, env["GITHUB_SHA"], draft_id)
        else:
            plan = process(client, Path(staging), tag, sha, run_id, repo_id, env["GITHUB_SHA"], approved,
                           draft_id=draft_id, reviewed_packages=reviewed)
    if mode in ("verify", "verify-packages", "verify-draft"):
        with open(env["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
            out.write(f"plan={plan}\n")


if __name__ == "__main__":
    try:
        main(sys.argv[1])
    except Blocked as error:
        summary("Stopped. " + str(error))
        sys.exit(1)
    except Exception as error:
        # Do not leak signed redirect URLs, exception payloads or response bodies.
        summary("Stopped on an unexpected " + type(error).__name__ + ". Inspect the inputs and existing assets.")
        sys.exit(1)
