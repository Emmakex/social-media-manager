# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
"""Offline candidate: stdin image bytes -> JSON line + normalized image bytes.
No network, paths supplied by the caller, credentials, or publishing operations.
Run in a dedicated no-network, unprivileged sandbox before exposing to uploads.
"""
import io
import json
import resource
import signal
import struct
import sys
import warnings
import zlib

MAX_BYTES = 5 * 1024 * 1024
MAX_PIXELS = 16_000_000
PNG = b"\x89PNG\r\n\x1a\n"


def dimensions(width, height):
    if width <= 0 or height <= 0 or width * height > MAX_PIXELS:
        raise ValueError("invalid dimensions")


def preflight(data):
    if not 0 < len(data) <= MAX_BYTES:
        raise ValueError("invalid input size")
    if data.startswith(PNG):
        # Reject animated PNG before native decoding; bound chunks and validate CRC.
        offset = len(PNG)
        count = 0
        while offset + 12 <= len(data):
            size, kind = struct.unpack_from(">I4s", data, offset)
            end = offset + 12 + size
            count += 1
            if end > len(data) or count > 8192:
                raise ValueError("invalid PNG chunks")
            if zlib.crc32(data[offset + 4:end - 4]) != struct.unpack_from(">I", data, end - 4)[0]:
                raise ValueError("invalid PNG CRC")
            if count == 1:
                if kind != b"IHDR" or size != 13:
                    raise ValueError("invalid PNG header")
                dimensions(*struct.unpack_from(">II", data, offset + 8))
            elif kind == b"IHDR":
                raise ValueError("duplicate PNG header")
            if kind in (b"acTL", b"fcTL", b"fdAT"):
                raise ValueError("animation not allowed")
            if kind == b"IEND":
                if size or end != len(data):
                    raise ValueError("invalid PNG end")
                return "PNG"
            offset = end
        raise ValueError("missing PNG end")
    if data.startswith(b"\xff\xd8") and data.endswith(b"\xff\xd9"):
        return "JPEG"
    raise ValueError("unsupported format")


def normalize(data):
    from PIL import Image, ImageFile, ImageOps

    expected = preflight(data)
    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    ImageFile.LOAD_TRUNCATED_IMAGES = False
    with warnings.catch_warnings():
        warnings.simplefilter("error", Image.DecompressionBombWarning)
        with Image.open(io.BytesIO(data), formats=[expected]) as probe:
            if probe.format != expected or getattr(probe, "n_frames", 1) != 1:
                raise ValueError("unsupported image")
            dimensions(*probe.size)
            probe.verify()
        with Image.open(io.BytesIO(data), formats=[expected]) as source:
            if source.format != expected or getattr(source, "n_frames", 1) != 1:
                raise ValueError("unsupported image")
            dimensions(*source.size)
            source.load()
            oriented = ImageOps.exif_transpose(source)
            dimensions(*oriented.size)
            alpha = expected == "PNG" and ("A" in oriented.getbands() or "transparency" in oriented.info)
            mode = "RGBA" if alpha else "RGB"
            # Fresh pixel-only image: do not copy source metadata, profiles or comments.
            pixels = oriented.convert(mode)
            clean = Image.new(mode, pixels.size)
            clean.paste(pixels)
            output = io.BytesIO()
            if expected == "JPEG":
                clean.save(output, format="JPEG", quality=90, optimize=False)
            else:
                clean.save(output, format="PNG", compress_level=6)
            normalized = output.getvalue()
            if len(normalized) > MAX_BYTES or preflight(normalized) != expected:
                raise ValueError("invalid normalized size or format")
            return {"mime": "image/jpeg" if expected == "JPEG" else "image/png",
                    "width": clean.width, "height": clean.height,
                    "byteLength": len(normalized)}, normalized


def restrict_resources():
    # Process-level guardrails, not a substitute for OS filesystem/network sandboxing.
    resource.setrlimit(resource.RLIMIT_AS, (512 * 1024 * 1024,) * 2)
    resource.setrlimit(resource.RLIMIT_CPU, (8, 8))
    resource.setrlimit(resource.RLIMIT_CORE, (0, 0))
    signal.alarm(12)


def main():
    try:
        if len(sys.argv) != 1:
            raise ValueError("no arguments accepted")
        restrict_resources()
        data = sys.stdin.buffer.read(MAX_BYTES + 1)
        meta, image = normalize(data)
        sys.stdout.buffer.write(json.dumps(meta, separators=(",", ":")).encode("ascii") + b"\n" + image)
        sys.stdout.buffer.flush()
        return 0
    except Exception:
        # Never disclose input, filesystem details or decoder error internals.
        print("IMAGE_REJECTED", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
