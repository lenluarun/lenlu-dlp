"""Read-only revalidation of the candidate, independent of a mutable release draft."""
import json
import os
from pathlib import Path
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from attach_release import (Blocked, GitHub, REPO, SUMS, check_source, check_tag,
                            inspect_build, require, stage_all, valid_sha)
from release_assets import version

def collect(api, folder, pin, trusted, repo_id):
    tag, sha, run_id = pin["tag"], pin["source"], pin["run"]
    require(valid_sha(sha) and isinstance(run_id, int) and run_id > 0, "Invalid review coordinates")
    require(tag == "v4.6.1" and version(tag) == json.loads(Path("package.json").read_text())["version"],
            "Review is restricted to the 4.6.1 candidate")
    check_source(tag, sha, trusted)
    check_tag(api, tag, sha)
    # The reference permits explicitly withheld Mac packages under the
    # existing draft-only validation rules. It never grants draft write access.
    args = tag, sha, run_id, repo_id, pin["draft"]
    attempt, selected = inspect_build(api, *args)
    require(attempt == pin["attempt"] and set(selected) == {"Android","Windows-x64","Linux-x64"},
            "Review the new signing status or packaging attempt first")
    files = stage_all(api, folder, selected, tag, sha, run_id, attempt)
    require(files[SUMS]["digest"] == pin["checksums"], "Different package bytes from the approved review")
    check_tag(api, tag, sha)
    require(inspect_build(api, *args) == (attempt, selected), "Build changed during verification")
    return files

def main():
    env = os.environ
    require(env.get("GITHUB_REPOSITORY")==REPO and env.get("RUNNER_ENVIRONMENT")=="github-hosted",
            "Use an isolated hosted review runner")
    pin = json.loads(Path("docs/validation/4.6.1-review.json").read_text())
    output = Path(env["RUNNER_TEMP"]) / "review"
    with tempfile.TemporaryDirectory(dir=output.parent) as tmp:
        folder = Path(tmp)
        files = collect(GitHub().api, folder, pin, env["GITHUB_SHA"], int(env["GITHUB_REPOSITORY_ID"]))
        require(set(files) == {p.name for p in folder.iterdir()}, "Unexpected review files")
        (folder / "REVIEW-ONLY.txt").write_text(
            "LENLU DLP 4.6.1 | Review only\n"
            "These packages are not a stable release. Do not publish or distribute them.\n"
            "The Windows installer is unsigned. Linux has integrity checks only.\n"
            "The APK and AAB are signed. Check the installed app's signer before any upgrade.\n"
            "The Mac and iOS distributions are not included.\n"
            "Check SHA256SUMS.txt before testing and preserve your media.\n"
        )
        folder.rename(output)
    print("Verified the six review packages. No release was created or changed.")

if __name__ == "__main__":
    try:
        main()
    except Blocked as error:
        sys.exit(str(error))
