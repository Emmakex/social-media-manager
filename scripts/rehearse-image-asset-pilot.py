#!/usr/bin/env python3
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
"""Rehearse the isolated asset-only pilot with a verified private runtime.
No live mode, provider operations, dependency installation or service changes.
The bootstrap script, release pins and exact source commit must be independently reviewed.
"""
import argparse
import importlib.util
import json
import os
from pathlib import Path
import pwd
import subprocess
import sys
import tempfile

TESTS = (
    "test/image-asset-pilot-fixture.test.ts",
    "test/image-asset-pilot-journal.test.ts",
    "test/image-asset-pilot-simulation.test.ts",
    "test/image-asset-pilot-preflight.test.ts",
    "test/linkedin-image-asset-pilot.test.ts",
    "test/linkedin-rest-image-contract.test.ts",
    "test/linkedin-media-capability.test.ts",
)
CLI = "scripts/linkedin-image-asset-pilot.ts"


def load_verifier(name, filename):
    # Load from the independently reviewed bootstrap directory, not an
    # unverified target checkout. Suppress Python cache files.
    sys.dont_write_bytecode = True
    path = Path(__file__).resolve().parent / filename
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.verify


def check_environment():
    uid = os.getuid()
    owner = pwd.getpwuid(uid)
    if uid == 0 or os.geteuid() != uid or os.environ.get("HOME") != owner.pw_dir:
        raise ValueError("unprivileged canonical owner required")
    if os.uname().sysname != "Linux" or os.uname().machine != "x86_64":
        raise ValueError("Linux x86_64 required")
    home = Path(owner.pw_dir)
    if home.resolve(strict=True) != home:
        raise ValueError("noncanonical owner home")
    return home


def clean_env(home):
    # No inherited NODE_OPTIONS, NODE_PATH, proxy, extra CA, credentials,
    # debug, loader, or CI settings. These tests use synthetic enrollments.
    return {"PATH": "/usr/bin:/bin", "HOME": str(home), "TMPDIR": str(home),
            "LANG": "C.UTF-8", "LC_ALL": "C.UTF-8", "TZ": "UTC"}


def rehearse(args, verify_source, verify_runtime, run=subprocess.run, owner_home=None):
    if args.mode not in ("synthetic", "owner-preflight"):
        raise ValueError("offline modes only")
    home = check_environment() if owner_home is None else owner_home
    if args.mode == "owner-preflight" and not (sys.stdin.isatty() and sys.stdout.isatty()):
        raise ValueError("interactive owner terminal required")
    source = Path(args.checkout)
    runtime = Path(args.directory)
    binary = runtime / "node"
    def recheck():
        a = verify_source(str(source), args.commit)
        b = verify_runtime(args)
        if a["commit"] != args.commit or a["sourceMatchesReviewedCommit"] is not True \
                or b["version"] != args.version or b["binarySha256"] != args.binary_sha256 \
                or b["matchesReviewedPins"] is not True:
            raise ValueError("unexpected review evidence")
        return a["verifiedFiles"]
    count = recheck()
    # Do not touch the actual owner vault in the synthetic tests. The selected
    # suites are all built-in Node tests with closed transports and local fixtures.
    with tempfile.TemporaryDirectory(prefix="smm-pilot-rehearsal-") as temp:
        env = clean_env(Path(temp))
        version = run([str(binary), "--version"], cwd=source, env=env,
                      stdin=subprocess.DEVNULL, capture_output=True, timeout=10, check=True)
        if version.stdout != (args.version + "\n").encode("ascii"):
            raise ValueError("runtime version differs")
        run([str(binary), "--experimental-strip-types", "--test", *TESTS],
            cwd=source, env=env, stdin=subprocess.DEVNULL, timeout=120, check=True)
    if recheck() != count:
        raise ValueError("source inventory changed")
    if args.mode == "owner-preflight":
        # Explicit local-only CLI; no apply is available. The runtime has been
        # rechecked before allowing local access to the existing owner vault.
        env = clean_env(home)
        for mode in ("status", "preflight", "status"):
            run([str(binary), "--experimental-strip-types", CLI, mode],
                cwd=source, env=env, timeout=30, check=True)
        if recheck() != count:
            raise ValueError("source inventory changed")
    return {"schema": "asset-pilot-rehearsal-v1", "commit": args.commit,
            "version": args.version, "binarySha256": args.binary_sha256,
            "verifiedFiles": count, "syntheticSuites": len(TESTS),
            "ownerPreflightRun": args.mode == "owner-preflight",
            "readinessVerified": False, "publicationEnabled": False,
            "liveExecutionEnabled": False}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=("synthetic", "owner-preflight"), required=True)
    for name in ("checkout", "commit", "directory", "version", "archive-sha256",
                 "keyring-sha256", "binary-sha256", "signer"):
        parser.add_argument("--" + name, required=True)
    try:
        args = parser.parse_args()
        source = load_verifier("pilot_source_verify", "verify-image-pilot-checkout.py")
        runtime = load_verifier("pilot_runtime_verify", "verify-private-node.py")
        print(json.dumps(rehearse(args, source, runtime), sort_keys=True))
    except Exception:
        print("IMAGE_ASSET_PILOT_REHEARSAL_BLOCKED", file=sys.stderr)
        return 1
    print("IMAGE_ASSET_PILOT_REHEARSAL_OK_NO_PROVIDER_REQUEST")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
