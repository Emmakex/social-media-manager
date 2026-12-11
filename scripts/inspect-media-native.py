#!/usr/bin/env python3
# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
"""Read-only ELF inventory for the exact prepared Pillow wheel.
No loading of shared objects, dynamic tracing, network, or vulnerability clearance.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess

TARGETS = {"png_read_info", "png_read_end", "png_read_update_info",
           "png_start_read_image", "png_read_row", "png_read_rows", "png_read_image",
           "tj3LoadImage12", "tj3LoadImage16"}
LIMIT = 128 * 1024 * 1024

def inspect(root):
    root = root.resolve(strict=True)
    site = root / "venv/lib/python3.12/site-packages"
    if not site.is_dir() or site.resolve(strict=True) != site:
        raise ValueError("unexpected prepared worker layout")
    objects = []
    for dirname in ("PIL", "pillow.libs"):
        folder = site / dirname
        if not folder.is_dir() or folder.resolve(strict=True) != folder:
            raise ValueError("missing native inventory directory")
        for path in sorted(folder.rglob("*")):
            if path.is_symlink():
                raise ValueError("unexpected symbolic link")
            if not path.is_file() or ".so" not in path.name:
                continue
            if path.stat().st_size > LIMIT:
                raise ValueError("oversized native object")
            with path.open("rb") as f:
                if f.read(4) != b"\x7fELF":
                    raise ValueError("non-ELF native object")
            rel = str(path.relative_to(site))
            dynamic = subprocess.check_output(
                ["/usr/bin/readelf", "-dW", str(path)], text=True, timeout=10)
            symbols = subprocess.check_output(
                ["/usr/bin/readelf", "--dyn-syms", "--wide", str(path)],
                text=True, timeout=10)
            imports, exports = set(), set()
            for line in symbols.splitlines():
                parts = line.split()
                if len(parts) < 8 or not parts[0].endswith(":"):
                    continue
                symbol = parts[7].split("@", 1)[0]
                if symbol in TARGETS:
                    (imports if parts[6] == "UND" else exports).add(symbol)
            objects.append({"path": rel,
                            "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
                            "needed": sorted(re.findall(r"Shared library: \[([^\]]+)\]", dynamic)),
                            "reviewed_imports": sorted(imports),
                            "reviewed_exports": sorted(exports)})
    if not objects or not any(x["path"].startswith("PIL/_imaging.") for x in objects):
        raise ValueError("missing Pillow core extension")
    dist = site / "pillow-13.0.0.dist-info"
    if not dist.is_dir() or dist.resolve(strict=True) != dist:
        raise ValueError("missing exact wheel metadata")
    license_files = sorted(str(p.relative_to(dist)) for p in dist.rglob("*")
                           if p.is_file() and not p.is_symlink()
                           and ("license" in str(p.relative_to(dist)).lower()
                                or "copying" in p.name.lower()))
    return {"schema": "smm-native-inventory-v1", "objects": objects,
            "license_files": license_files,
            "limitations": "Dynamic symbols only; absence is not proof against static linking, indirect calls or other vulnerabilities."}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--worker", type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(inspect(args.worker), sort_keys=True))
    print("MEDIA_NATIVE_INVENTORY_RECORDED_NOT_SECURITY_CLEARANCE")

if __name__ == "__main__":
    main()
