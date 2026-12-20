"""Shared contract for packages.yml and the read-only release verifier. Python stdlib only."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

WORKFLOW = ".github/workflows/packages.yml"
REPO = "lenluarun/lenlu-dlp"
GROUPS = {
    "Linux-x64": ("tar.gz", "AppImage", "deb"),
    "Windows-x64": ("exe",),
    "macOS-arm64": ("zip", "dmg"),
    "macOS-x64": ("zip", "dmg"),
    "Android": ("apk", "aab"),
}
MAX_SIZE = 2**31 - 1
PROOF = "package-record.json"
SUMS = "SHA256SUMS.txt"


class Blocked(Exception):
    """Safe to display. Never put API bodies, tokens or redirect URLs here."""


def require(ok, message):
    if not ok:
        raise Blocked(message)


def version(tag):
    require(isinstance(tag, str) and re.fullmatch(r"v(0|[1-9][0-9]{0,4})(?:\.(0|[1-9][0-9]{0,4})){2}", tag),
            "Expected canonical vX.Y.Z tag")
    require(tuple(map(int, tag[1:].split("."))) >= (4, 6, 0), "Unsupported release format")
    return tag[1:]


def filenames(tag, group):
    return sorted(f"Lenlu-DLP-{version(tag)}-{group}.{ext}" for ext in GROUPS[group])


def file_info(path):
    require(path.is_file() and not path.is_symlink() and 0 < path.stat().st_size <= MAX_SIZE,
            f"Missing or invalid file {path.name}")
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return {"size": path.stat().st_size, "digest": "sha256:" + digest.hexdigest()}


def record(group, tag, sha, run_id, attempt, folder):
    files = {name: file_info(folder / name) for name in filenames(tag, group)}
    return {"schema": 1, "repository": REPO, "workflow": WORKFLOW, "tag": tag,
            "commit": sha, "run_id": run_id, "attempt": attempt, "platform": group, "files": files}


def stage(group):
    env = os.environ
    tag = env["GITHUB_REF_NAME"]
    sha = env["GITHUB_SHA"]
    require(env["GITHUB_EVENT_NAME"] == "push" and env["GITHUB_REPOSITORY"] == REPO and
            env["GITHUB_REF"] == "refs/tags/" + tag and
            env["GITHUB_WORKFLOW_REF"] == f"{REPO}/{WORKFLOW}@refs/tags/{tag}" and
            env["GITHUB_WORKFLOW_SHA"] == sha, "Only the packaging workflow on a matching tag push may stage files")
    target = "Linux-x64" if group == "Android" else group
    require(group in GROUPS and target == env["RUNNER_OS"] + "-" + env["RUNNER_ARCH"].lower(),
            "Packaging runner does not match target platform")
    require(subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip() == sha,
            "Checkout does not match tag event")
    require(json.loads(Path("package.json").read_text())["version"] == version(tag), "Version mismatch")
    source = Path("installer" if group == "Windows-x64" else "dist")
    output = Path("release-stage")
    output.mkdir(exist_ok=False)
    for name in filenames(tag, group):
        src = source / name
        require(not src.is_symlink() and src.is_file(), f"Missing regular file {name}")
        shutil.copyfile(src, output / name)
    proof = record(group, tag, sha, int(env["GITHUB_RUN_ID"]), int(env["GITHUB_RUN_ATTEMPT"]), output)
    (output / PROOF).write_text(json.dumps(proof, sort_keys=True), encoding="utf-8")


if __name__ == "__main__":
    stage(sys.argv[1])
