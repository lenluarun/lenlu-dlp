"""Validate the decoded provisioning profile before selecting a signing identity."""
import datetime as dt
import hashlib
from pathlib import Path
import plistlib
import re
import sys

BUNDLE = "com.lenlu.dlp"


def validate(profile, team, identities, now):
    if not re.fullmatch(r"[0-9A-Z]{10}", team) or profile.get("TeamIdentifier") != [team]:
        raise ValueError("Wrong Apple team")
    if "iOS" not in profile.get("Platform", []) or not profile.get("ExpirationDate", now) > now:
        raise ValueError("Expired or incompatible provisioning profile")
    ent = profile.get("Entitlements", {})
    if (ent.get("application-identifier") != f"{team}.{BUNDLE}" or
            ent.get("com.apple.developer.team-identifier") != team or
            ent.get("get-task-allow") is not False or ent.get("beta-reports-active") is not True or
            "ProvisionedDevices" in profile or profile.get("ProvisionsAllDevices")):
        raise ValueError("Expected an App Store profile for com.lenlu.dlp")
    uuid = profile.get("UUID", "")
    if not re.fullmatch(r"[A-Fa-f0-9]{8}(?:-[A-Fa-f0-9]{4}){3}-[A-Fa-f0-9]{12}", uuid):
        raise ValueError("Invalid profile identifier")
    # Match the SHA-1 certificate identifier printed by Apple's security utility.
    ids = {hashlib.sha1(c).hexdigest().upper() for c in profile.get("DeveloperCertificates", [])}
    matches = ids.intersection(re.findall(r'\b([A-F0-9]{40}) "Apple Distribution: [^"\n]+ \(' + team + r'\)"', identities))
    if len(matches) != 1:
        raise ValueError("Expected one valid Apple Distribution identity included in the profile")
    return uuid, matches.pop()


def export_options(team, uuid, identity):
    return dict(method="app-store-connect", destination="export", teamID=team,
                signingStyle="manual", signingCertificate=identity,
                provisioningProfiles={BUNDLE: uuid}, manageAppVersionAndBuildNumber=False,
                uploadSymbols=True)


if __name__ == "__main__":
    root, team = Path(sys.argv[1]), sys.argv[2]
    profile = plistlib.loads((root / "profile.plist").read_bytes())
    uuid, identity = validate(profile, team, (root / "identities").read_text(),
                              dt.datetime.now(dt.timezone.utc).replace(tzinfo=None))
    (root / "ExportOptions.plist").write_bytes(plistlib.dumps(export_options(team, uuid, identity)))
    print(uuid)
