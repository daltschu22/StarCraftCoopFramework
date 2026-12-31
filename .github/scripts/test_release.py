import unittest
from unittest.mock import patch

import release


SHA = "a" * 40
REPO = "owner/project"
MAIN = "refs/heads/main"
PR = {"merged_at": "today", "merge_commit_sha": SHA, "base": {"ref": "main", "repo": {"full_name": REPO}}, "number": 42}


def tag(version, sha="b" * 40):
    return {"name": version, "commit": {"sha": sha}}


class ReleaseTests(unittest.TestCase):
    def test_artifacts_and_manual_drafts(self):
        self.assertEqual(release.plan("workflow_dispatch", "refs/heads/dev", SHA, "", REPO)[0], "artifacts")
        self.assertEqual(release.plan("workflow_dispatch", MAIN, SHA, "v1.2.3-rc.1", REPO), ("draft", "v1.2.3-rc.1", ""))
        self.assertEqual(release.plan("push", "refs/tags/v1.2.3", SHA, "", REPO), ("draft", "v1.2.3", ""))
        with self.assertRaises(ValueError):
            release.plan("workflow_dispatch", "refs/heads/dev", SHA, "v1.2.3", REPO)
        with self.assertRaises(ValueError):
            release.plan("workflow_dispatch", MAIN, SHA, "v1.2.3\nfoo", REPO)

    @patch("release.time.sleep")
    @patch("release.api")
    def test_only_a_merged_pr_at_the_pushed_commit(self, api, sleep):
        api.return_value = [dict(PR, merged_at=None), dict(PR, merge_commit_sha="f" * 40),
                            dict(PR, base={"ref": "dev"}), dict(PR, base={"ref": "main", "repo": {"full_name": "other/repo"}})]
        self.assertEqual(release.plan("push", MAIN, SHA, "", REPO)[0], "skip")
        api.side_effect = [[], [PR], [tag("v0.4.1")], {"status": "ahead"}]
        self.assertEqual(release.plan("push", MAIN, SHA, "", REPO), ("publish", "v0.4.2", 42))

    @patch("release.api")
    def test_numeric_versions_prereleases_and_stale_runs(self, api):
        api.return_value = {"status": "ahead"}
        self.assertEqual(release.next_patch([], SHA), "v0.0.1")
        self.assertEqual(release.next_patch([tag("v0.9.99"), tag("v0.10.9"), tag("v0.10.12"),
                                             tag("v2.0.0-rc.1"), tag("nightly")], SHA), "v0.10.13")
        self.assertIsNone(release.next_patch([tag("v1.0.0", SHA)], SHA))
        api.return_value = {"status": "behind"}
        self.assertIsNone(release.next_patch([tag("v1.0.0")], SHA))

    def test_missing_duplicate_or_damaged_assets_fail_closed(self):
        good = {"name": "game.zip", "state": "uploaded", "digest": "sha256:abc"}
        for assets in ([], [good, good], [dict(good, digest="wrong")], [dict(good, state="starter")]):
            with self.assertRaises(ValueError):
                release.verify_assets(assets, {"game.zip": "sha256:abc"})

    def test_versioned_asset_names(self):
        self.assertEqual(
            release.files_for("v0.4.2"),
            (
                "StarCraftCoopLauncher-v0.4.2.exe",
                "StarCraftCoopLauncher-v0.4.2.zip",
                "StarCraftCoopMapKit-v0.4.2.zip",
                "Checksums-v0.4.2.txt",
            ),
        )
        with self.assertRaises(ValueError):
            release.files_for("0.4.2")

    @patch.dict("os.environ", {"GITHUB_REPOSITORY": REPO})
    @patch("release.Path.read_bytes", return_value=b"fixture")
    @patch("release.subprocess.run")
    @patch("release.api")
    def test_draft_upload_verify_publish_and_retry(self, api, upload, read):
        files = release.files_for("v0.4.2")
        digest = "sha256:" + release.hashlib.sha256(b"fixture").hexdigest()
        assets = [{"state": "uploaded", "digest": digest, "name": name} for name in files]
        draft = {"id": 8, "target_commitish": SHA, "draft": True, "tag_name": "v0.4.2",
                 "assets": assets, "body": f"notes\n\n<!-- auto-release 123 {SHA} -->"}
        published = dict(draft, draft=False, html_url="release-url")
        for initial in ([], [dict(draft, assets=assets[:2])]):
            with self.subTest(retry=bool(initial)):
                api.reset_mock()
                api.side_effect = ([initial] if initial else [[], dict(draft, assets=[])]) + [
                    draft, [tag("v0.4.1")], {"status": "ahead"}, published, {"object": {"sha": SHA}}]
                release.publish("v0.4.2", SHA, "123", "notes")
                self.assertEqual(upload.call_args.args[0][7:], list(files[2 if initial else 0:]))
                self.assertEqual(api.call_args_list[-2].kwargs["payload"], {"draft": False, "make_latest": "true"})
                if not initial:
                    self.assertEqual(api.call_args_list[1].kwargs["payload"]["target_commitish"], SHA)
        api.side_effect = [[dict(draft, body="manual release")]]
        with self.assertRaises(ValueError):
            release.publish("v0.4.2", SHA, "123", "notes")
        api.side_effect = [[published]]
        release.publish("v0.4.2", SHA, "123", "notes")
