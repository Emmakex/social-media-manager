# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
# Real GPG signatures over disposable synthetic archives. Never execute a binary.
import argparse
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import subprocess
import tarfile
import tempfile
import unittest

SPEC = importlib.util.spec_from_file_location(
    "stage_private_node", Path(__file__).resolve().parents[1] / "scripts/stage-private-node.py")
MOD = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MOD)


class PrivateNodeStage(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix="smm-node-signature-")
        cls.addClassCleanup(cls.temp.cleanup)
        cls.root = Path(cls.temp.name)
        cls.home = cls.root / "signer"
        cls.home.mkdir(mode=0o700)
        cls.keys = cls.root / "keyring"
        cls.keys.mkdir(mode=0o700)
        cls.gpg = ["/usr/bin/gpg", "--homedir", str(cls.home), "--batch", "--no-tty"]
        subprocess.run(cls.gpg + ["--pinentry-mode", "loopback", "--passphrase", "",
                                   "--quick-generate-key", "SMM Synthetic Test Signer",
                                   "ed25519", "sign", "1d"],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=30)
        listing = subprocess.check_output(cls.gpg + ["--with-colons", "--list-keys"], timeout=10).decode()
        cls.fingerprint = next(row.split(":")[9] for row in listing.splitlines() if row.startswith("fpr:"))
        public = subprocess.check_output(cls.gpg + ["--export", cls.fingerprint], timeout=10)
        subprocess.run(["/usr/bin/gpg", "--homedir", str(cls.keys), "--batch", "--import"],
                       input=public, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
        cls.keyring = cls.keys / "pubring.kbx"
        assert cls.keyring.is_file()

    def setUp(self):
        self.temp_case = tempfile.TemporaryDirectory(prefix="case-", dir=self.root)
        self.addCleanup(self.temp_case.cleanup)
        self.work = Path(self.temp_case.name)
        self.version = "v24.99.1"  # Fictional version, never released or executed.
        self.name = f"node-{self.version}-linux-x64.tar.xz"
        self.member = f"node-{self.version}-linux-x64/bin/node"
        self.archive = self.work / self.name
        self.manifest = self.work / "SHASUMS256.txt"
        self.sig = self.work / "SHASUMS256.txt.sig"
        self.out = self.work / f"node-{self.version}-private"
        self.binary = bytearray(128)
        self.binary[:6] = b"\x7fELF\x02\x01"
        self.binary[18:20] = b"\x3e\x00"
        self.binary[64:] = b"X" * 64
        self.make_archive()
        self.sign()

    def make_archive(self, kind="regular"):
        with tarfile.open(self.archive, "w:xz") as tar:
            info = tarfile.TarInfo(self.member)
            if kind == "symlink":
                info.type = tarfile.SYMTYPE
                info.linkname = "/usr/bin/node"
                tar.addfile(info)
                return
            info.size = len(self.binary)
            if kind == "wrong-architecture":
                self.binary[18:20] = b"\xb7\x00"
            tar.addfile(info, io.BytesIO(self.binary))
            if kind == "duplicate":
                tar.addfile(info, io.BytesIO(self.binary))

    def sign(self, duplicate=False):
        self.pin = MOD.digest(self.archive)
        line = f"{self.pin}  {self.name}\n"
        self.manifest.write_text(line * (2 if duplicate else 1), encoding="ascii")
        self.sig.unlink(missing_ok=True)
        subprocess.run(self.gpg + ["--pinentry-mode", "loopback", "--passphrase", "",
                                   "--local-user", self.fingerprint, "--output", str(self.sig),
                                   "--detach-sign", str(self.manifest)],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)

    def args(self, **changes):
        values = dict(version=self.version, archive=str(self.archive),
                      manifest=str(self.manifest), signature=str(self.sig), keyring=str(self.keyring),
                      archive_sha256=self.pin, keyring_sha256=MOD.digest(self.keyring),
                      signer=self.fingerprint, output=str(self.out))
        values.update(changes)
        return argparse.Namespace(**values)

    def test_signed_private_stage_and_no_overwrite(self):
        report = MOD.stage(self.args())
        self.assertEqual(report["primarySigner"], self.fingerprint)
        self.assertEqual(report["binarySha256"], hashlib.sha256(self.binary).hexdigest())
        self.assertTrue(report["signatureVerified"])
        self.assertFalse(report["binaryExecuted"])
        self.assertFalse(report["liveExecutionEnabled"])
        self.assertEqual((self.out / "node").read_bytes(), self.binary)
        self.assertEqual((self.out / "node").stat().st_mode & 0o777, 0o500)
        self.assertEqual(self.out.stat().st_mode & 0o777, 0o700)
        self.assertEqual(json.loads((self.out / "receipt.json").read_text()), report)
        with self.assertRaises(ValueError):
            MOD.stage(self.args())
        self.assertEqual((self.out / "node").read_bytes(), self.binary)

    def test_wrong_signer_keyring_or_archive_pin(self):
        for kwargs in ({"signer": "A" * 40}, {"keyring_sha256": "a" * 64},
                       {"archive_sha256": "a" * 64}):
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                MOD.stage(self.args(**kwargs))
            self.assertFalse(self.out.exists())

    def test_modified_manifest_signature_or_archive(self):
        original = self.manifest.read_bytes()
        self.manifest.write_bytes(original + b"\n")
        with self.assertRaises(ValueError):
            MOD.stage(self.args())
        self.manifest.write_bytes(original)
        signature = self.sig.read_bytes()
        self.sig.write_bytes(signature[:-1] + bytes([signature[-1] ^ 1]))
        with self.assertRaises(ValueError):
            MOD.stage(self.args())
        self.sig.write_bytes(signature)
        self.archive.write_bytes(self.archive.read_bytes() + b"extra")
        with self.assertRaises(ValueError):
            MOD.stage(self.args())
        self.assertFalse(self.out.exists())

    def test_signed_but_duplicate_or_unsafe_binary_members(self):
        for kind in ("symlink", "duplicate", "wrong-architecture"):
            with self.subTest(kind=kind):
                self.make_archive(kind)
                self.sign()
                with self.assertRaises(ValueError):
                    MOD.stage(self.args())
                self.assertFalse(self.out.exists())

    def test_duplicate_signed_manifest_entry_and_input_symlink(self):
        self.sign(duplicate=True)
        with self.assertRaises(ValueError):
            MOD.stage(self.args())
        self.sign()
        link = self.work / "archive-link"
        link.symlink_to(self.archive)
        with self.assertRaises(OSError):
            MOD.stage(self.args(archive=str(link)))
        self.assertFalse(self.out.exists())


if __name__ == "__main__":
    unittest.main()
