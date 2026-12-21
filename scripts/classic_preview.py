"""One explicit Windows Classic preview. Never edit the withdrawn or stable releases."""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from attach_release import (Blocked, GitHub, REPO, SUMS, check_source, check_tag, file_info,
                            filenames, inspect_build, require, stage_all)

TAG = "classic-4.6.1-preview.1"
BASE = "v4.6.1"
SOURCE = "2f2f092eac9f2d2f254ef1630912cf678d0284e1"
RUN = 50637992987
REVIEW = "sha256:27ab10ec49aae342c88e7b39afc3a8f830378c6eba1132069325d2f4336168d1"
WIN = {"Lenlu-DLP-4.6.1-Windows-Classic-x64" + ext for ext in (".exe", "-portable.zip")}
KEEP = set(filenames(BASE, "Android") + filenames(BASE, "Linux-x64"))
ROOT = Path("preview")
NOTES = """Windows Classic restores the original desktop interface in an Edge app window.
The Rust host uses OGD sign-in, account setup, recovery and signed device licenses.
Existing OGD CLI credentials are recognized under the same Windows user profile.

* **Windows x64** — choose the installer or extract the entire portable ZIP. Microsoft Edge is required. Both are unsigned and intended for manual testing. Classic uses its own install folder and shortcuts. It shares settings and license data with the current Rust desktop app. Close that app first and back up your media. Updates are manual.
* **Android** — signed release APK for devices and AAB for store submission. Verify signer continuity before upgrading.
* **Linux x64** — Debian, AppImage and portable tar archive with SHA-256 integrity checks.
* **Apple** — macOS and iOS remain in testing pending distribution signing.

Check the included SHA256SUMS.txt before installation. This preview does not change the stable update channel.
Android and Linux are unchanged from [4.6.1 attempt 3](https://github.com/lenluarun/lenlu-dlp/actions/runs/50637992987/attempts/3).
"""


def inventory(folder, names):
    require({p.name for p in folder.iterdir()} == names, "Unexpected or missing preview files")
    return {name: file_info(folder / name) for name in sorted(names)}


def checksums(files):
    return "".join(f"{info['digest'][7:]}  {name}\n" for name, info in sorted(files.items())
                   if name != SUMS).encode("ascii")


def stage(api, env):
    inventory(ROOT, WIN)
    check_source(BASE, SOURCE, env["GITHUB_SHA"])
    check_tag(api, BASE, SOURCE)
    # This reference selects the verified withheld-Mac policy. No access to draft contents.
    coordinates = BASE, SOURCE, RUN, int(env["GITHUB_REPOSITORY_ID"]), 489702022
    attempt, selected = inspect_build(api, *coordinates)
    require(attempt == 3 and set(selected) == {"Android", "Linux-x64", "Windows-x64"},
            "Re-review the new tag attempt before proceeding")
    with tempfile.TemporaryDirectory(dir=".") as temp:
        folder = Path(temp)
        files = stage_all(api, folder, selected, BASE, SOURCE, RUN, attempt)
        require(files[SUMS]["digest"] == REVIEW, "The reviewed source packages changed")
        for name in KEEP:
            (folder / name).rename(ROOT / name)
    check_tag(api, BASE, SOURCE)
    files = inventory(ROOT, WIN | KEEP)
    (ROOT / SUMS).write_bytes(checksums(files))
    print(checksums(files).decode("ascii"))


def verify_release(record, files, draft):
    require(record["tag_name"] == TAG and record["draft"] is draft and record["prerelease"]
            and record["body"].replace("\r\n", "\n").strip() == NOTES.strip(), "Unexpected release record")
    assets = record["assets"]
    require(len(assets) == len(files) and {a["name"] for a in assets} == set(files),
            "Wrong prerelease inventory")
    for asset in assets:
        expected = files[asset["name"]]
        require(asset["state"] == "uploaded" and asset["digest"] == expected["digest"]
                and asset["size"] == expected["size"], "Prerelease digest or size mismatch")


def publish(github, env):
    require(env["GITHUB_EVENT_NAME"] == "push" and env["GITHUB_REF"] == "refs/tags/" + TAG,
            "Only the dedicated preview tag can publish")
    def verify_ref():
        ref = github.api("git/ref/tags/" + TAG)["object"]
        require(ref["type"] == "commit" and ref["sha"] == env["GITHUB_SHA"], "Preview tag changed")
    verify_ref()
    files = inventory(ROOT, WIN | KEEP | {SUMS})
    require(checksums(files) == (ROOT / SUMS).read_bytes(), "Invalid preview checksums")
    endpoint = f"repos/{REPO}/releases"
    def submit(method, url, data):
        response = subprocess.run(["gh", "api", "-X", method, url, "--input", "-"],
                                  input=json.dumps(data).encode(), stdout=subprocess.PIPE,
                                  stderr=subprocess.DEVNULL)
        require(response.returncode == 0, "GitHub refused prerelease " + method)
        return json.loads(response.stdout)
    releases = github.api("releases?per_page=100")
    require(len(releases) < 100 and all(r["tag_name"] != TAG for r in releases),
            "Existing preview or incomplete inventory. No changes made.")
    record = submit("POST", endpoint, {
        "tag_name": TAG, "target_commitish": env["GITHUB_SHA"], "prerelease": True,
        "draft": True, "make_latest": "false", "name": "LENLU DLP 4.6.1 · Windows Classic preview 1",
        "body": NOTES,
    })
    verify_release(record, {}, True)
    release_id = record["id"]
    for name in files:
        github.upload(release_id, ROOT / name)
    verify_ref()
    verify_release(github.api(f"releases/{release_id}"), files, True)
    published = submit("PATCH", endpoint + f"/{release_id}",
                       {"draft": False, "prerelease": True, "make_latest": "false"})
    verify_release(published, files, False)
    print(published["html_url"])


if __name__ == "__main__":
    try:
        env = os.environ
        require(env.get("GITHUB_REPOSITORY") == REPO and env.get("RUNNER_ENVIRONMENT") == "github-hosted",
                "Run only in the project workflow")
        if sys.argv[1:] == ["stage"]:
            stage(GitHub().api, env)
        elif sys.argv[1:] == ["publish"]:
            publish(GitHub(), env)
        else:
            raise Blocked("Choose stage or publish")
    except Blocked as error:
        sys.exit(str(error))
