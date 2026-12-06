# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Rehearsal orchestration tests: no real binary, owner enrollment or network.
import argparse
import importlib.util
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

SPEC = importlib.util.spec_from_file_location(
    "rehearse_image_asset_pilot",
    Path(__file__).resolve().parents[1] / "scripts/rehearse-image-asset-pilot.py")
MOD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MOD)


class Rehearsal(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="smm-rehearsal-test-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.args = argparse.Namespace(mode="synthetic", checkout=str(self.root / "source"),
            commit="a" * 40, directory=str(self.root / "runtime"),
            version="v24.99.1", binary_sha256="b" * 64,
            archive_sha256="c" * 64, keyring_sha256="d" * 64, signer="E" * 40)
        self.events = []

    def source(self, path, commit):
        self.events.append(("source", path, commit))
        return {"commit": commit, "sourceMatchesReviewedCommit": True, "verifiedFiles": 10}

    def runtime(self, args):
        self.events.append(("runtime", args.binary_sha256))
        return {"version": args.version, "binarySha256": args.binary_sha256,
                "matchesReviewedPins": True}

    def run_command(self, cmd, **kwargs):
        self.events.append(("run", cmd, kwargs))
        self.assertEqual(cmd[0], str(Path(self.args.directory) / "node"))
        self.assertEqual(kwargs["cwd"], Path(self.args.checkout))
        self.assertEqual(set(kwargs["env"]), {"PATH", "HOME", "TMPDIR", "LANG", "LC_ALL", "TZ"})
        self.assertTrue(kwargs["check"])
        return subprocess.CompletedProcess(cmd, 0, stdout=(self.args.version + "\n").encode())

    def rehearse(self, **changes):
        return MOD.rehearse(self.args, changes.get("source", self.source),
                            changes.get("runtime", self.runtime),
                            changes.get("run", self.run_command), owner_home=self.root)

    def test_synthetic_runs_exact_suites_and_rechecks_in_clean_environment(self):
        with patch.dict(os.environ, {"NODE_OPTIONS": "--require bad.js",
                                     "NODE_EXTRA_CA_CERTS": "/tmp/untrusted.pem",
                                     "HTTPS_PROXY": "http://example.invalid",
                                     "ACCESS_TOKEN": "fixture-secret"}):
            report = self.rehearse()
        self.assertEqual([x[0] for x in self.events],
                         ["source", "runtime", "run", "run", "source", "runtime"])
        commands = [x for x in self.events if x[0] == "run"]
        self.assertEqual(commands[0][1][1:], ["--version"])
        self.assertEqual(commands[1][1][1:],
                         ["--experimental-strip-types", "--test", *MOD.TESTS])
        self.assertNotEqual(commands[1][2]["env"]["HOME"], str(self.root))
        self.assertFalse(Path(commands[1][2]["env"]["HOME"]).exists())
        self.assertFalse(report["ownerPreflightRun"])
        self.assertFalse(report["liveExecutionEnabled"])
        self.assertFalse(report["publicationEnabled"])
        self.assertEqual(report["syntheticSuites"], 7)

    def test_integrity_or_test_failure_stops_before_owner_preflight(self):
        self.args.mode = "owner-preflight"
        with patch.object(MOD.sys.stdin, "isatty", return_value=True), \
                patch.object(MOD.sys.stdout, "isatty", return_value=True):
            with self.assertRaises(ValueError):
                self.rehearse(runtime=lambda _: {"version": self.args.version,
                    "binarySha256": "f" * 64, "matchesReviewedPins": True})
            self.assertFalse(any(x[0] == "run" for x in self.events))
            self.events.clear()
            def fail(cmd, **kwargs):
                self.run_command(cmd, **kwargs)
                if "--test" in cmd:
                    raise subprocess.CalledProcessError(1, cmd)
                return subprocess.CompletedProcess(cmd, 0, stdout=(self.args.version+"\n").encode())
            with self.assertRaises(subprocess.CalledProcessError):
                self.rehearse(run=fail)
            self.assertEqual(len([x for x in self.events if x[0] == "run"]), 2)

    def test_owner_preflight_runs_only_local_commands_after_synthetic_tests(self):
        self.args.mode = "owner-preflight"
        with patch.object(MOD.sys.stdin, "isatty", return_value=True), \
                patch.object(MOD.sys.stdout, "isatty", return_value=True):
            report = self.rehearse()
        self.assertEqual([x[0] for x in self.events],
            ["source", "runtime", "run", "run", "source", "runtime",
             "run", "run", "run", "source", "runtime"])
        calls = [x for x in self.events if x[0] == "run"]
        self.assertEqual([x[1][1:] for x in calls[2:]],
            [["--experimental-strip-types", MOD.CLI, m] for m in ("status", "preflight", "status")])
        self.assertTrue(all(x[2]["env"]["HOME"] == str(self.root) for x in calls[2:]))
        self.assertTrue(report["ownerPreflightRun"])
        self.assertFalse(report["liveExecutionEnabled"])

    def test_wrong_version_or_noninteractive_or_live_mode_denied(self):
        with self.assertRaises(ValueError):
            self.rehearse(run=lambda cmd, **kw: subprocess.CompletedProcess(cmd,0,stdout=b"v24.0.0\n"))
        self.events.clear()
        self.args.mode = "owner-preflight"
        with patch.object(MOD.sys.stdin, "isatty", return_value=False), self.assertRaises(ValueError):
            self.rehearse()
        self.assertEqual(self.events, [])
        self.args.mode = "apply"
        with self.assertRaises(ValueError):
            self.rehearse()
        self.assertEqual(self.events, [])


if __name__ == "__main__":
    unittest.main()
