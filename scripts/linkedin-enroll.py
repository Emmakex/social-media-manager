# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
"""Collect credentials without terminal echo, shell arguments or environment variables."""
import getpass
import json
import os
import pathlib
import subprocess
import sys
import warnings

def main():
    if os.getuid() == 0 or not sys.stdin.isatty():
        raise ValueError("interactive owner terminal required")
    if os.path.lexists(pathlib.Path.home() / ".smm-linkedin-personal"):
        raise ValueError("existing enrollment must not be overwritten")
    warnings.simplefilter("error", getpass.GetPassWarning)
    root = pathlib.Path(__file__).resolve().parents[1]
    data = {"clientId":getpass.getpass("LinkedIn Client ID: "),
            "clientSecret":getpass.getpass("LinkedIn Client Secret: "),
            "accessToken":getpass.getpass("LinkedIn access token: ")}
    result = subprocess.run(["node","--experimental-strip-types",str(root/"scripts/linkedin-enroll.ts")],
                            input=json.dumps(data).encode(), cwd=root, check=False)
    return result.returncode

if __name__ == "__main__":
    try:
        sys.exit(main())
    except (Exception, KeyboardInterrupt):
        print("LINKEDIN_ENROLLMENT_ABORTED", file=sys.stderr)
        sys.exit(1)
