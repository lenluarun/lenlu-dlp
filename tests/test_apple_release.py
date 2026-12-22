import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import subprocess
import unittest
from scripts.ios_profile import BUNDLE, validate, export_options


class ProfileTests(unittest.TestCase):
    def setUp(self):
        self.team = "ABCDEFGHIJ"
        self.now = dt.datetime(2026, 6, 1)
        self.leaf = b"sample identifier for tests"
        self.pin = hashlib.sha1(self.leaf).hexdigest().upper()
        self.identity = f'1) {self.pin} "Apple Distribution: Example ({self.team})"'
        self.profile = {
            "TeamIdentifier": [self.team], "Platform": ["iOS"],
            "UUID": "01234567-89AB-CDEF-0123-456789ABCDEF",
            "ExpirationDate": self.now + dt.timedelta(days=1),
            "DeveloperCertificates": [self.leaf],
            "Entitlements": {"get-task-allow": False, "beta-reports-active": True,
                             "application-identifier": f"{self.team}.{BUNDLE}",
                             "com.apple.developer.team-identifier": self.team},
        }

    def test_approved_export_is_manual_and_retains_the_verified_build_number(self):
        uuid, identity = validate(self.profile, self.team, self.identity, self.now)
        options = export_options(self.team, uuid, identity)
        self.assertEqual(options["provisioningProfiles"], {BUNDLE: self.profile["UUID"]})
        self.assertEqual(options["signingCertificate"], self.pin)
        self.assertEqual(options["method"], "app-store-connect")
        self.assertEqual(options["destination"], "export")
        self.assertFalse(options["manageAppVersionAndBuildNumber"])

    def test_reject_incompatible_or_untrusted_profiles(self):
        for change in [
            {"UUID": "../x"}, {"ExpirationDate": self.now}, {"TeamIdentifier": ["OTHERS"]},
            {"Platform": ["macOS"]}, {"DeveloperCertificates": [b"unknown"]},
            {"ProvisionedDevices": ["device"]}, {"ProvisionsAllDevices": True},
            *({"Entitlements": {**self.profile["Entitlements"], key: value}}
              for key, value in [("get-task-allow", True), ("beta-reports-active", False),
                                 ("application-identifier", self.team + ".*"),
                                 ("com.apple.developer.team-identifier", "OTHER")])
        ]:
            with self.subTest(change=change), self.assertRaises(ValueError):
                validate({**self.profile, **change}, self.team, self.identity, self.now)
        with self.assertRaises(ValueError):
            validate(self.profile, self.team, self.identity.replace("Distribution", "Development"), self.now)

    def test_ref_and_credential_checks_before_import(self):
        version = json.loads(Path("package.json").read_text())["version"]
        secret = "test-secret-must-never-appear"
        base = dict(PATH=os.environ["PATH"], GITHUB_REPOSITORY="lenluarun/lenlu-dlp",
                    RUNNER_ENVIRONMENT="github-hosted", LENLU_P12_PASSWORD=secret,
                    RELEASE_VERSION=version, IOS_ACTION="validate")
        for platform, ref, event, error in [
            ("macos", "refs/heads/main", "push", "matching version tag"),
            ("macos", "refs/tags/v" + version, "push", "Developer ID"),
            ("ios", "refs/heads/other", "workflow_dispatch", "current main"),
            ("ios", "refs/heads/main", "pull_request", "current main"),
            ("ios", "refs/heads/main", "workflow_dispatch", "Apple Distribution")
        ]:
            with self.subTest(platform=platform, ref=ref, event=event):
                result = subprocess.run(["bash", "scripts/apple-release.sh", platform],
                                        env=dict(base, GITHUB_REF=ref, GITHUB_EVENT_NAME=event),
                                        text=True, capture_output=True)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn(error, result.stderr)
                self.assertNotIn(secret, result.stderr + result.stdout)
