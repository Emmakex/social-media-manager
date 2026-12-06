#!/usr/bin/env python3
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
"""Verify a staged private Node binary against independently reviewed exact pins.
Offline only: never executes the binary or issues an authorization.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys

HEX = re.compile(r"[a-f0-9]{64}\Z")
FPR = re.compile(r"[A-F0-9]{40}\Z")
VERSION = re.compile(r"v24\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\Z")
LIMIT = 192 * 1024 * 1024


def private_dir(path):
    if not path.is_absolute() or path.resolve(strict=True) != path:
        raise ValueError("noncanonical directory")
    s = path.lstat()
    if not stat.S_ISDIR(s.st_mode) or s.st_uid != os.getuid() or stat.S_IMODE(s.st_mode) != 0o700:
        raise ValueError("private directory required")


def read_checked(dfd, name, mode, limit, retain=False):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=dfd)
    with os.fdopen(fd, "rb") as f:
        before = os.fstat(f.fileno())
        if not stat.S_ISREG(before.st_mode) or before.st_uid != os.getuid() or before.st_nlink != 1 \
                or stat.S_IMODE(before.st_mode) != mode or not 0 < before.st_size <= limit:
            raise ValueError("unsafe staged file")
        h = hashlib.sha256()
        total = 0
        parts = []
        while True:
            chunk = f.read(min(1024 * 1024, limit + 1 - total))
            if not chunk:
                break
            total += len(chunk)
            if total > limit:
                raise ValueError("file limit")
            h.update(chunk)
            if retain:
                parts.append(chunk)
        after = os.fstat(f.fileno())
        current = os.stat(name, dir_fd=dfd, follow_symlinks=False)
        identity = lambda s: (s.st_dev, s.st_ino, s.st_mode, s.st_uid, s.st_nlink,
                              s.st_size, s.st_mtime_ns, s.st_ctime_ns)
        if total != before.st_size or identity(before) != identity(after) \
                or identity(after) != identity(current):
            raise ValueError("staged file changed")
        return (b"".join(parts) if retain else h.hexdigest())


def reject_duplicates(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate receipt field")
        result[key] = value
    return result


def verify(args):
    if not VERSION.fullmatch(args.version) or not FPR.fullmatch(args.signer) \
            or any(not HEX.fullmatch(v) for v in
                   (args.archive_sha256, args.keyring_sha256, args.binary_sha256)):
        raise ValueError("independent exact pins required")
    root = Path(args.directory)
    if root.name != "node-" + args.version + "-private":
        raise ValueError("wrong runtime directory")
    private_dir(root.parent)
    private_dir(root)
    expected = {"schema": "private-node-stage-v1", "version": args.version,
                "archiveSha256": args.archive_sha256, "keyringSha256": args.keyring_sha256,
                "primarySigner": args.signer, "binarySha256": args.binary_sha256,
                "signatureVerified": True, "binaryExecuted": False, "liveExecutionEnabled": False}
    dfd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        initial = os.fstat(dfd)
        if initial.st_uid != os.getuid() or stat.S_IMODE(initial.st_mode) != 0o700 \
                or sorted(os.listdir(dfd)) != ["node", "receipt.json"]:
            raise ValueError("unexpected staged inventory")
        raw = read_checked(dfd, "receipt.json", 0o600, 8192, retain=True)
        receipt = json.loads(raw.decode("ascii"), object_pairs_hook=reject_duplicates)
        if type(receipt) is not dict or set(receipt) != set(expected) \
                or any(type(receipt[k]) is not type(v) or receipt[k] != v for k, v in expected.items()):
            raise ValueError("receipt does not match independent pins")
        if read_checked(dfd, "node", 0o500, LIMIT) != args.binary_sha256:
            raise ValueError("binary digest mismatch")
        if sorted(os.listdir(dfd)) != ["node", "receipt.json"]:
            raise ValueError("inventory changed")
        current = root.lstat()
        if (initial.st_dev, initial.st_ino, initial.st_mode, initial.st_uid, initial.st_mtime_ns,
                initial.st_ctime_ns) != (current.st_dev, current.st_ino, current.st_mode, current.st_uid,
                                          current.st_mtime_ns, current.st_ctime_ns):
            raise ValueError("directory changed")
    finally:
        os.close(dfd)
    return {"schema": "private-node-recheck-v1", "version": args.version,
            "binarySha256": args.binary_sha256, "matchesReviewedPins": True,
            "binaryExecuted": False, "liveExecutionEnabled": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("directory", "version", "archive-sha256", "keyring-sha256", "binary-sha256", "signer"):
        parser.add_argument("--" + name, required=True)
    try:
        print(json.dumps(verify(parser.parse_args()), sort_keys=True))
    except Exception:
        print("PRIVATE_NODE_RECHECK_REJECTED", file=sys.stderr)
        return 1
    print("PRIVATE_NODE_RECHECK_OK_NO_EXECUTION")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
