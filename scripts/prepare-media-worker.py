#!/usr/bin/env python3
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
"""Build a private, offline worker candidate. Never installs units or starts services."""
import argparse
import hashlib
import io
import os
import platform
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import venv
import zipfile

WHEEL_SHA = "42d63be3af4f9b951b199b0a9d23365d37ab14687e6d77b74940432c8515c4ca"
SOURCE = {
    "normalize_image.py": "b8ec6a973023bd9e2d5d33924d963bbe41c2a6fe",
    "test_normalize_image.py": "28ef57680b6ed3459b951e4d800fabd93e7f5844",
}
MAX_WHEEL = 32 * 1024 * 1024
MAX_EXTRACTED = 128 * 1024 * 1024

def require(condition, message):
    if not condition:
        raise ValueError(message)

def blob_sha(data):
    return hashlib.sha1(b"blob " + str(len(data)).encode("ascii") + b"\0" + data).hexdigest()

def extract_wheel(raw, dest):
    require(hashlib.sha256(raw).hexdigest() == WHEEL_SHA, "wheel hash mismatch")
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        entries = archive.infolist()
        require(len(entries) <= 10000 and sum(x.file_size for x in entries) <= MAX_EXTRACTED,
                "wheel expansion limit")
        seen = set()
        for item in entries:
            parts = item.filename.rstrip("/").split("/")
            key = "/".join(parts)
            kind = stat.S_IFMT(item.external_attr >> 16)
            require(all(p not in ("", ".", "..") for p in parts)
                    and "\\" not in item.filename and key not in seen
                    and parts[0] in ("PIL", "pillow.libs", "pillow-13.0.0.dist-info")
                    and kind in (0, stat.S_IFREG, stat.S_IFDIR),
                    "unsafe wheel entry")
            seen.add(key)
        archive.extractall(dest)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--wheel", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    require(os.getuid() != 0, "build only as unprivileged user")
    require(sys.version_info[:2] == (3, 12) and platform.system() == "Linux"
            and platform.machine() == "x86_64", "requires Linux x86_64 CPython 3.12")
    require(args.wheel.name.endswith(".whl") and "cp312-cp312" in args.wheel.name
            and "manylinux" in args.wheel.name and "x86_64" in args.wheel.name,
            "wrong wheel platform")
    with args.wheel.open("rb") as stream:
        raw = stream.read(MAX_WHEEL + 1)
    require(0 < len(raw) <= MAX_WHEEL and hashlib.sha256(raw).hexdigest() == WHEEL_SHA,
            "wheel hash or length mismatch")
    media = Path(__file__).resolve().parent.parent / "media"
    source = {}
    for name, digest in SOURCE.items():
        data = (media / name).read_bytes()
        require(blob_sha(data) == digest, "normalizer or fixture changed; recertify")
        source[name] = data
    os.umask(0o077)
    output = args.output.absolute()
    require(output.parent.resolve() == output.parent, "canonical output parent required")
    # Exclusive creation: never overwrite an installed or prior candidate.
    output.mkdir(mode=0o700)
    try:
        for name, data in source.items():
            (output / name).write_bytes(data)
        venv.EnvBuilder(with_pip=False, symlinks=False).create(output / "venv")
        site = output / "venv/lib/python3.12/site-packages"
        require(site.is_dir(), "unexpected virtual environment layout")
        extract_wheel(raw, site)
        python = output / "venv/bin/python"
        subprocess.run([str(python), "-I", "-B", "-c",
                        "import PIL; assert PIL.__version__ == '13.0.0'"],
                       check=True, timeout=30)
        subprocess.run([str(python), "-I", "-B", "-u",
                        str(output / "test_normalize_image.py"), "-v"],
                       check=True, timeout=120)
        print("MEDIA_WORKER_CANDIDATE_PREPARED_NO_INSTALL_NO_DEPLOY")
    except BaseException:
        shutil.rmtree(output)
        raise

if __name__ == "__main__":
    main()
