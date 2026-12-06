# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Exact checkout recheck: local disposable Git fixtures, no provider or vault.
import importlib.util
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

SPEC = importlib.util.spec_from_file_location(
    "verify_image_pilot_checkout",
    Path(__file__).resolve().parents[1] / "scripts/verify-image-pilot-checkout.py")
MOD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MOD)


class CheckoutReview(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="smm-pilot-source-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.git("init", "--quiet")
        self.git("config", "user.name", "Synthetic Source Reviewer")
        self.git("config", "user.email", "fixture@example.invalid")
        self.git("config", "commit.gpgsign", "false")
        (self.root / ".gitignore").write_text("ignored/\n")
        (self.root / "src").mkdir(mode=0o700)
        self.file = self.root / "src" / "fixture.ts"
        self.file.write_text("export const fixture = true;\n")
        self.git("add", ".")
        self.git("commit", "--quiet", "-m", "Synthetic reviewed commit")
        self.commit = self.git("rev-parse", "HEAD").decode().strip()
        self.git("checkout", "--quiet", "--detach", self.commit)

    def git(self, *args):
        return subprocess.check_output(
            ["/usr/bin/git", "-C", str(self.root), *args],
            env={"PATH": "/usr/bin:/bin", "LC_ALL": "C", "HOME": str(self.root),
                 "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": "/dev/null"},
            stderr=subprocess.PIPE, timeout=15)

    def test_exact_detached_checkout(self):
        result = MOD.verify(str(self.root), self.commit)
        self.assertEqual(result["verifiedFiles"], 2)
        self.assertTrue(result["sourceMatchesReviewedCommit"])
        self.assertFalse(result["liveExecutionEnabled"])
        with self.assertRaises(ValueError):
            MOD.verify(str(self.root), "0" * 40)

    def test_modified_or_missing_source_even_assume_unchanged(self):
        original = self.file.read_bytes()
        self.git("update-index", "--assume-unchanged", "src/fixture.ts")
        self.file.write_bytes(original + b"// tampered\n")
        with self.assertRaises(ValueError):
            MOD.verify(str(self.root), self.commit)
        self.file.unlink()
        with self.assertRaises(ValueError):
            MOD.verify(str(self.root), self.commit)

    def test_extra_ignored_paths_and_unsafe_links(self):
        (self.root / "ignored").mkdir()
        (self.root / "ignored" / "loader.js").write_text("fixture")
        with self.assertRaises(ValueError):
            MOD.verify(str(self.root), self.commit)
        (self.root / "ignored" / "loader.js").unlink()
        (self.root / "ignored").rmdir()
        self.file.chmod(0o666)
        with self.assertRaises(ValueError):
            MOD.verify(str(self.root), self.commit)
        self.file.chmod(0o600)
        other = self.root / "alias"
        os.link(self.file, other)
        with self.assertRaises(ValueError):
            MOD.verify(str(self.root), self.commit)
        other.unlink()
        self.file.unlink()
        self.file.symlink_to(self.root / ".gitignore")
        with self.assertRaises(OSError):
            MOD.verify(str(self.root), self.commit)

    def test_attached_head_rejected(self):
        self.git("checkout", "--quiet", "-b", "fixture-attached")
        with self.assertRaises(ValueError):
            MOD.verify(str(self.root), self.commit)


if __name__ == "__main__":
    unittest.main()
