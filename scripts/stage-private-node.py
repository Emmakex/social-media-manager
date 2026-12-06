#!/usr/bin/env python3
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
"""Offline staging only. No download, installation, binary execution or live grant.
All pins must come from an independently reviewed official release and keyring.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tarfile
import tempfile

HEX = re.compile(r"[a-f0-9]{64}\Z")
FPR = re.compile(r"[A-F0-9]{40}\Z")
VERSION = re.compile(r"v24\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\Z")
ARCHIVE_LIMIT = 128 * 1024 * 1024
BINARY_LIMIT = 192 * 1024 * 1024


def digest(path):
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def private_parent(path):
    if not path.is_absolute() or path.resolve(strict=True) != path:
        raise ValueError("noncanonical output parent")
    s = path.lstat()
    if not stat.S_ISDIR(s.st_mode) or s.st_uid != os.getuid() or stat.S_IMODE(s.st_mode) != 0o700:
        raise ValueError("private output parent required")


def snapshot(src, dst, maximum):
    # Snapshot exact bytes before verification; no symlinks or special files.
    fd = os.open(src, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as f, dst.open("xb") as out:
        s = os.fstat(f.fileno())
        if not stat.S_ISREG(s.st_mode) or not 0 < s.st_size <= maximum:
            raise ValueError("input size or type rejected")
        total = 0
        while True:
            chunk = f.read(min(1024 * 1024, maximum + 1 - total))
            if not chunk:
                break
            total += len(chunk)
            if total > maximum:
                raise ValueError("input limit exceeded")
            out.write(chunk)
        if total != s.st_size:
            raise ValueError("input changed")
        out.flush()
        os.fsync(out.fileno())


def verify_signature(work, fingerprint):
    home = work / "gpg-home"
    home.mkdir(mode=0o700)
    # gpgv verifies against only the reviewed, digest-pinned snapshot.
    result = subprocess.run(
        ["/usr/bin/gpgv", "--homedir", str(home), "--keyring", str(work / "release-keys.kbx"),
         "--status-fd", "1", str(work / "SHASUMS256.txt.sig"), str(work / "SHASUMS256.txt")],
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        env={"PATH": "/usr/bin:/bin", "LC_ALL": "C", "HOME": str(home)},
        timeout=30, check=False,
    )
    if result.returncode:
        raise ValueError("signature verification failed")
    lines = result.stdout.decode("ascii", "strict").splitlines()
    tags = [line.split()[1] for line in lines if line.startswith("[GNUPG:] ")]
    if set(tags) & {"BADSIG", "ERRSIG", "EXPSIG", "EXPKEYSIG", "REVKEYSIG", "KEYEXPIRED",
                    "SIGEXPIRED", "KEYREVOKED", "NO_PUBKEY", "NODATA", "FAILURE"}:
        raise ValueError("invalid or expired signer")
    valid = [line.split() for line in lines if line.startswith("[GNUPG:] VALIDSIG ")]
    # VALIDSIG includes the signing key fingerprint and optional primary key
    # fingerprint. The independently reviewed pin is the primary fingerprint.
    if len(valid) != 1 or len(valid[0]) not in (11, 12):
        raise ValueError("unexpected signature evidence")
    fields = valid[0]
    primary = fields[11] if len(fields) == 12 else fields[2]
    if primary != fingerprint or not FPR.fullmatch(fields[2]) or fields[9] not in ("8", "9", "10"):
        raise ValueError("unapproved signer or digest algorithm")
    return primary


def stage(args):
    if not VERSION.fullmatch(args.version) or not HEX.fullmatch(args.archive_sha256) \
            or not HEX.fullmatch(args.keyring_sha256) or not FPR.fullmatch(args.signer):
        raise ValueError("explicit exact release pins required")
    if os.uname().sysname != "Linux" or os.uname().machine != "x86_64":
        raise ValueError("Linux x86_64 required")
    output = Path(args.output)
    private_parent(output.parent)
    if output.name != "node-" + args.version + "-private" or os.path.lexists(output):
        raise ValueError("exclusive versioned output required")
    archive_name = "node-" + args.version + "-linux-x64.tar.xz"
    target = "node-" + args.version + "-linux-x64/bin/node"
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix=".node-verify-", dir=output.parent) as temp:
        work = Path(temp)
        for src, name, maximum in (
            (args.archive, archive_name, ARCHIVE_LIMIT),
            (args.manifest, "SHASUMS256.txt", 1024 * 1024),
            (args.signature, "SHASUMS256.txt.sig", 65536),
            (args.keyring, "release-keys.kbx", 4 * 1024 * 1024),
        ):
            snapshot(Path(src), work / name, maximum)
        if digest(work / "release-keys.kbx") != args.keyring_sha256:
            raise ValueError("keyring digest mismatch")
        signer = verify_signature(work, args.signer)
        rows = [line.split() for line in (work / "SHASUMS256.txt").read_text(encoding="ascii").splitlines()]
        matches = [row for row in rows if len(row) == 2 and row[1].lstrip("*") == archive_name]
        if len(matches) != 1 or matches[0][0] != args.archive_sha256 \
                or digest(work / archive_name) != args.archive_sha256:
            raise ValueError("signed archive digest mismatch")
        # No tar.extract/all, symlinks, archive-defined paths or permissions.
        with tarfile.open(work / archive_name, "r:xz") as tar:
            found = []
            for item in tar:
                if item.name == target:
                    if not item.isreg() or not 64 <= item.size <= BINARY_LIMIT:
                        raise ValueError("invalid binary member")
                    found.append(item)
                    if len(found) > 1:
                        raise ValueError("duplicate binary member")
            if len(found) != 1:
                raise ValueError("missing exact binary member")
            source = tar.extractfile(found[0])
            if source is None:
                raise ValueError("missing binary data")
            with source, (work / "node").open("xb") as out:
                header = source.read(64)
                # ELF64 little-endian x86-64. This is format validation, not
                # execution or certification of the runtime's vulnerability state.
                if len(header) != 64 or header[:6] != b"\x7fELF\x02\x01" or header[18:20] != b"\x3e\x00":
                    raise ValueError("unexpected binary architecture")
                out.write(header)
                shutil.copyfileobj(source, out, length=1024 * 1024)
                out.flush()
                os.fsync(out.fileno())
            if (work / "node").stat().st_size != found[0].size:
                raise ValueError("incomplete binary extraction")
        report = {"schema": "private-node-stage-v1", "version": args.version,
                  "archiveSha256": args.archive_sha256, "keyringSha256": args.keyring_sha256,
                  "primarySigner": signer, "binarySha256": digest(work / "node"),
                  "signatureVerified": True, "binaryExecuted": False, "liveExecutionEnabled": False}
        # Only publish the prepared binary after all checks. Exclusive output
        # directory; a failed write leaves evidence, never overwrites a release.
        output.mkdir(mode=0o700)
        with (work / "node").open("rb") as src, (output / "node").open("xb") as dst:
            shutil.copyfileobj(src, dst)
            dst.flush()
            os.fchmod(dst.fileno(), 0o500)
            os.fsync(dst.fileno())
        with (output / "receipt.json").open("x", encoding="ascii") as f:
            json.dump(report, f, sort_keys=True)
            f.write("\n")
            f.flush()
            os.fsync(f.fileno())
        for directory in (output, output.parent):
            fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)
        return report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("version", "archive", "manifest", "signature", "keyring",
                 "archive-sha256", "keyring-sha256", "signer", "output"):
        parser.add_argument("--" + name, required=True)
    args = parser.parse_args()
    try:
        print(json.dumps(stage(args), sort_keys=True))
    except Exception:
        # Never print input paths, signature diagnostics or arbitrary archive data.
        print("PRIVATE_NODE_STAGE_REJECTED", file=__import__("sys").stderr)
        return 1
    print("PRIVATE_NODE_STAGED_NO_EXECUTION_NO_INSTALL")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
