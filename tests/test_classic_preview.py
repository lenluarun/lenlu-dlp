"""Exercise the release gate without connecting to GitHub or running a binary."""
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import classic_preview as preview


class ClassicPreview(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.env = dict(GITHUB_SHA="a"*40, GITHUB_EVENT_NAME="push", GITHUB_REF="refs/tags/"+preview.TAG)
        self.names = preview.WIN | preview.KEEP
        for name in self.names:
            (self.root / name).write_text(name)
        sums = preview.checksums(preview.inventory(self.root, self.names))
        (self.root / preview.SUMS).write_bytes(sums)
        self.files = preview.inventory(self.root, self.names | {preview.SUMS})

    def test_expected_files(self):
        self.assertEqual(len(self.files), 8)
        self.assertEqual(len(preview.WIN), 2)
        self.assertFalse(any("debug" in name or "Windows-x64.exe" in name for name in self.files))
        self.assertEqual(len(preview.checksums(self.files).splitlines()), 7)
        (self.root / "additional.exe").write_text("fixture")
        with self.assertRaises(preview.Blocked):
            preview.inventory(self.root, set(self.files))

    def test_only_explicit_preview_tag_can_publish(self):
        api = Mock()
        for change in [{"GITHUB_EVENT_NAME": "pull_request"}, {"GITHUB_REF": "refs/heads/main"},
                       {"GITHUB_REF": "refs/tags/v4.6.1"}]:
            with self.assertRaises(preview.Blocked):
                preview.publish(api, self.env | change)
        api.api.assert_not_called()

    def test_changed_input_or_existing_release_blocks_creation(self):
        client = Mock()
        ref = {"object": {"type": "commit", "sha": self.env["GITHUB_SHA"]}}
        client.api.side_effect = [ref, [{"tag_name": preview.TAG}], ref]
        with patch.object(preview, "ROOT", self.root), patch("subprocess.run") as request:
            with self.assertRaisesRegex(preview.Blocked, "Existing preview"):
                preview.publish(client, self.env)
            (self.root / preview.SUMS).write_text("invalid")
            with self.assertRaisesRegex(preview.Blocked, "checksums"):
                preview.publish(client, self.env)
            request.assert_not_called()
            client.upload.assert_not_called()

    def test_every_upload_must_match_before_publish(self):
        assets = [dict(name=k, state="uploaded", **info) for k, info in self.files.items()]
        record = dict(tag_name=preview.TAG, body=preview.NOTES, draft=True, prerelease=True, assets=assets)
        preview.verify_release(record, self.files, True)
        for change in [dict(draft=False), dict(prerelease=False), dict(tag_name=preview.BASE),
                       dict(assets=assets[:-1]), dict(assets=assets + [assets[0]])]:
            with self.assertRaises(preview.Blocked):
                preview.verify_release(record | change, self.files, True)
        assets[0]["digest"] = "sha256:" + "0"*64
        with self.assertRaises(preview.Blocked):
            preview.verify_release(record, self.files, True)
