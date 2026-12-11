#!/usr/bin/env python3
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
"""Offline checkout integrity check for the owner-local asset pilot.
Trusted, independently reviewed commit required. No hooks, install or execution.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys

SHA1 = re.compile(r"[a-f0-9]{40}\Z")
MAX_FILE = 16 * 1024 * 1024


def directory(path, private=False):
    if not path.is_absolute() or path.resolve(strict=True) != path:
        raise ValueError("noncanonical directory")
    s = path.lstat()
    if not stat.S_ISDIR(s.st_mode) or s.st_uid != os.getuid() or s.st_mode & 0o022:
        raise ValueError("unsafe directory")
    if private and stat.S_IMODE(s.st_mode) != 0o700:
        raise ValueError("private checkout required")


def read_regular(path, maximum, expected_executable=None):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as f:
        before = os.fstat(f.fileno())
        if not stat.S_ISREG(before.st_mode) or before.st_uid != os.getuid() or before.st_nlink != 1 \
                or before.st_mode & 0o7022 or not 0 <= before.st_size <= maximum:
            raise ValueError("unsafe checkout file")
        if expected_executable is not None and bool(before.st_mode & 0o100) != expected_executable:
            raise ValueError("checkout executable bit differs")
        data = f.read(maximum + 1)
        after = os.fstat(f.fileno())
        current = path.lstat()
        identity = lambda s: (s.st_dev, s.st_ino, s.st_mode, s.st_uid, s.st_nlink,
                              s.st_size, s.st_mtime_ns, s.st_ctime_ns)
        if len(data) != before.st_size or len(data) > maximum or identity(before) != identity(after) \
                or identity(after) != identity(current):
            raise ValueError("checkout file changed")
        return data


def git(root, *args):
    # No inherited git config, replacements, network or filters. The caller
    # supplies a trusted local object database and an independent commit pin.
    result = subprocess.run(
        ["/usr/bin/git", "--no-replace-objects", "--git-dir=" + str(root / ".git"),
         "--work-tree=" + str(root), *args],
        cwd=root, env={"PATH": "/usr/bin:/bin", "LC_ALL": "C", "HOME": str(root),
                       "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": "/dev/null",
                       "GIT_TERMINAL_PROMPT": "0", "GIT_NO_LAZY_FETCH": "1"},
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        timeout=30, check=True,
    )
    return result.stdout


def blob_id(data):
    return hashlib.sha1(b"blob " + str(len(data)).encode("ascii") + b"\0" + data,
                        usedforsecurity=False).hexdigest()


def verify(root, commit):
    root = Path(root)
    if not SHA1.fullmatch(commit):
        raise ValueError("exact commit required")
    directory(root, private=True)
    directory(root / ".git")
    if read_regular(root / ".git" / "HEAD", 128) != (commit + "\n").encode("ascii"):
        raise ValueError("detached exact HEAD required")
    if any(os.path.lexists(root / ".git" / "objects" / "info" / name)
           for name in ("alternates", "http-alternates")):
        raise ValueError("alternate object database denied")
    # Verify the local object graph, including the exact commit and tree.
    git(root, "fsck", "--strict", "--no-reflogs", "--no-dangling", commit)
    entries = git(root, "ls-tree", "-r", "-z", "--full-tree", commit)
    if not entries or len(entries) > 1024 * 1024 or not entries.endswith(b"\0"):
        raise ValueError("unexpected source inventory")
    expected = {}
    dirs = set()
    for entry in entries[:-1].split(b"\0"):
        header, name = entry.split(b"\t", 1)
        mode, kind, oid = header.decode("ascii").split(" ")
        name = name.decode("utf-8", "strict")
        parts = name.split("/")
        if kind != "blob" or mode not in ("100644", "100755") or not SHA1.fullmatch(oid) \
                or not all(p and p not in (".", "..") and p.lower() != ".git" for p in parts) \
                or any(ord(c) < 32 or ord(c) == 127 for c in name) or name in expected:
            raise ValueError("unsupported source entry")
        expected[name] = (mode, oid)
        dirs.update("/".join(parts[:i]) for i in range(1, len(parts)))
    observed_files = set()
    observed_dirs = set()
    for current, subdirs, files in os.walk(root, topdown=True, followlinks=False):
        path = Path(current)
        directory(path)
        if path == root:
            if ".git" not in subdirs:
                raise ValueError("missing git directory")
            subdirs.remove(".git")
        for name in subdirs:
            child = path / name
            directory(child)
            rel = child.relative_to(root).as_posix()
            if rel not in dirs:
                raise ValueError("unexpected source directory")
            observed_dirs.add(rel)
        for name in files:
            child = path / name
            rel = child.relative_to(root).as_posix()
            if rel not in expected:
                raise ValueError("unexpected source file")
            mode, oid = expected[rel]
            data = read_regular(child, MAX_FILE, mode == "100755")
            if blob_id(data) != oid:
                raise ValueError("source blob mismatch")
            observed_files.add(rel)
    if observed_files != set(expected) or observed_dirs != dirs:
        raise ValueError("incomplete checkout")
    if read_regular(root / ".git" / "HEAD", 128) != (commit + "\n").encode("ascii"):
        raise ValueError("HEAD changed")
    return {"schema": "asset-pilot-source-recheck-v1", "commit": commit,
            "verifiedFiles": len(expected), "detached": True,
            "sourceMatchesReviewedCommit": True, "liveExecutionEnabled": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--checkout", required=True)
    parser.add_argument("--commit", required=True)
    try:
        args = parser.parse_args()
        print(json.dumps(verify(args.checkout, args.commit), sort_keys=True))
    except Exception:
        print("IMAGE_ASSET_PILOT_SOURCE_REJECTED", file=sys.stderr)
        return 1
    print("IMAGE_ASSET_PILOT_SOURCE_VERIFIED_NO_EXECUTION")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
