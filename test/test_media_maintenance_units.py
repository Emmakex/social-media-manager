# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import importlib.util
import os
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "prepare-media-maintenance-units.py"
SPEC = importlib.util.spec_from_file_location("prepare_units", SCRIPT)
MOD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MOD)

class LiteralUnitsTests(unittest.TestCase):
    def test_exact_calendar_and_sandbox(self):
        root = "/home/ubuntu/.smm-cert.ABC/config/media-assets"
        units = MOD.render_units(root)
        self.assertEqual(len(units), 2)
        service_name = next(n for n in units if n.endswith(".service"))
        name = service_name.removesuffix(".service")
        self.assertRegex(name, r"^smm-media-maintenance-[0-9a-f]{32}$")
        service = units[service_name]
        timer = units[name + ".timer"]
        self.assertIn(f"BindPaths={root}:/run/{name}/media-assets\n", service)
        self.assertIn(f"RuntimeDirectory={name}\n", service)
        self.assertIn(f'"/run/{name}/media-assets"\n', service)
        self.assertNotIn("%", service)
        self.assertNotIn("@", name)
        for setting in ("PrivateNetwork=yes", "ProtectHome=tmpfs",
                        "ProtectSystem=strict", "NoNewPrivileges=yes",
                        "SystemCallFilter=~socket socketpair",
                        "SystemCallErrorNumber=EPERM", "RuntimeDirectoryMode=0700",
                        "CapabilityBoundingSet=", "MemoryMax=256M",
                        "TasksMax=32", "TimeoutStartSec=90s"):
            self.assertIn(setting + "\n", service)
        self.assertIn("OnCalendar=*-*-* *:00/5:00\n", timer)
        self.assertIn("Persistent=true\n", timer)
        self.assertEqual(units, MOD.render_units(root))
        self.assertNotEqual(set(units), set(MOD.render_units(
            "/home/ubuntu/other/config/media-assets")))

    def test_reject_unsafe_paths(self):
        for root in ("/etc/media-assets", "/home/ubuntu-other/media-assets",
                     "/home/ubuntu/a/../media-assets",
                     "/home/ubuntu/a/./media-assets",
                     "/home/ubuntu/a//media-assets",
                     "/home/ubuntu/a/media-assets/",
                     "/home/ubuntu/a/config",
                     "/home/ubuntu/a b/media-assets",
                     "/home/ubuntu/a%f/media-assets",
                     "/home/ubuntu/a:b/media-assets",
                     "/home/ubuntu/a\\b/media-assets",
                     "/home/ubuntu/a\nExecStart=x/media-assets",
                     "/home/ubuntu/a\"b/media-assets",
                     "/home/ubuntu/" + "a"*65 + "/media-assets"):
            with self.subTest(root=root):
                with self.assertRaises(ValueError):
                    MOD.render_units(root)

    def test_directory_checks(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve() / "media-assets"
            root.mkdir(mode=0o700)
            uid, gid = os.getuid(), root.stat().st_gid
            MOD.check_private_directory(root, uid, gid)
            with self.assertRaises(ValueError):
                MOD.check_private_directory(root, uid + 1, gid)
            root.chmod(0o755)
            with self.assertRaises(ValueError):
                MOD.check_private_directory(root, uid, gid)
            root.chmod(0o700)
            alias = root.with_name("alias")
            alias.symlink_to(root, target_is_directory=True)
            with self.assertRaises(ValueError):
                MOD.check_private_directory(alias, uid, gid)

    @unittest.skipIf(os.getuid() == 0, "preparer must refuse root")
    def test_prepare_exclusive_no_asset_mutation(self):
        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp).resolve()
            config = home / "config"
            config.mkdir(mode=0o700)
            root = config / "media-assets"
            root.mkdir(mode=0o700)
            sentinel = root / "synthetic"
            sentinel.write_bytes(b"fixture")
            output = home / "units"
            account = SimpleNamespace(pw_uid=os.getuid(),
                                      pw_gid=root.stat().st_gid, pw_dir=str(home))
            old_mask = os.umask(0o077)
            try:
                with patch.object(MOD, "HOME", home), patch.object(
                    MOD.pwd, "getpwnam", return_value=account
                ):
                    names = MOD.prepare(str(root), str(output))
                    self.assertEqual(sorted(p.name for p in output.iterdir()), names)
                    self.assertEqual(output.stat().st_mode & 0o777, 0o700)
                    for name in names:
                        self.assertEqual((output / name).stat().st_mode & 0o777, 0o600)
                    with self.assertRaises(FileExistsError):
                        MOD.prepare(str(root), str(output))
                    with self.assertRaises(ValueError):
                        MOD.prepare(str(root), str(root / "units"))
                    self.assertEqual(sentinel.read_bytes(), b"fixture")
                    self.assertEqual(list(root.iterdir()), [sentinel])
            finally:
                os.umask(old_mask)

if __name__ == "__main__":
    unittest.main()
