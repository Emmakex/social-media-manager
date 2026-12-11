# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import io
import json
from pathlib import Path
import struct
import subprocess
import sys
import unittest
import zlib

from PIL import Image, PngImagePlugin

WORKER = Path(__file__).with_name("normalize_image.py")
MAX_BYTES = 5 * 1024 * 1024


def make_image(fmt, mode="RGB", size=(32, 24), **options):
    out = io.BytesIO()
    Image.new(mode, size).save(out, fmt, **options)
    return out.getvalue()


def invoke(data):
    return subprocess.run([sys.executable, "-I", str(WORKER)], input=data,
                          capture_output=True, timeout=15, check=False)


class NormalizerTests(unittest.TestCase):
    def accept(self, data):
        result = invoke(data)
        self.assertEqual(result.returncode, 0, result.stderr)
        header, payload = result.stdout.split(b"\n", 1)
        meta = json.loads(header)
        self.assertEqual(meta["byteLength"], len(payload))
        self.assertLessEqual(len(payload), MAX_BYTES)
        output = Image.open(io.BytesIO(payload))
        output.load()
        self.assertEqual(output.size, (meta["width"], meta["height"]))
        return meta, output

    def reject(self, data):
        result = invoke(data)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(result.stdout, b"")

    def test_jpeg_orientation_and_metadata(self):
        exif = Image.Exif()
        exif[274] = 6
        exif[270] = "private-description"
        data = make_image("JPEG", exif=exif, comment=b"private-comment")
        meta, image = self.accept(data)
        self.assertEqual(meta["mime"], "image/jpeg")
        self.assertEqual(image.size, (24, 32))
        self.assertFalse(image.getexif())
        self.assertNotIn("comment", image.info)

    def test_png_alpha_and_metadata(self):
        info = PngImagePlugin.PngInfo()
        info.add_text("secret", "private-description")
        meta, image = self.accept(make_image("PNG", mode="RGBA", pnginfo=info))
        self.assertEqual(meta["mime"], "image/png")
        self.assertEqual(image.mode, "RGBA")
        self.assertNotIn("secret", image.info)
        self.assertEqual(image.getpixel((0, 0))[3], 0)

    def test_invalid_and_oversized(self):
        good = make_image("PNG")
        for data in (b"", b"not an image", make_image("GIF"), good[:-1],
                     good + b"trailing", b"x" * (MAX_BYTES + 1)):
            with self.subTest(length=len(data)):
                self.reject(data)
        corrupt = bytearray(good)
        corrupt[29] ^= 1
        self.reject(bytes(corrupt))

    def test_png_dimensions_before_decode(self):
        data = bytearray(make_image("PNG"))
        struct.pack_into(">II", data, 16, 5000, 5000)
        struct.pack_into(">I", data, 29, zlib.crc32(data[12:29]))
        self.reject(bytes(data))

    def test_animated_png(self):
        output = io.BytesIO()
        Image.new("RGB", (16, 16), "red").save(
            output, "PNG", save_all=True,
            append_images=[Image.new("RGB", (16, 16), "blue")],
            duration=100, loop=0)
        self.reject(output.getvalue())

    def test_static_webp_to_png(self):
        for lossless in (True, False):
            with self.subTest(lossless=lossless):
                data = make_image("WEBP", mode="RGBA", lossless=lossless)
                meta, image = self.accept(data)
                self.assertEqual(meta["mime"], "image/png")
                self.assertEqual(image.size, (32, 24))
                self.assertEqual(image.mode, "RGBA")
                self.assertEqual(image.getpixel((0, 0))[3], 0)

    def test_webp_metadata_and_orientation(self):
        exif = Image.Exif()
        exif[274] = 6
        exif[270] = "private-description"
        data = make_image("WEBP", lossless=True, exif=exif)
        meta, image = self.accept(data)
        self.assertEqual(meta["mime"], "image/png")
        self.assertEqual(image.size, (24, 32))
        self.assertFalse(image.getexif())

    def test_webp_invalid_extent_animation_and_dimensions(self):
        good = make_image("WEBP", lossless=True)
        for data in (good[:-1], good + b"trailing", b"RIFF" + b"\x00" * 4 + b"WEBP"):
            self.reject(data)
        output = io.BytesIO()
        Image.new("RGB", (16, 16), "red").save(
            output, "WEBP", save_all=True,
            append_images=[Image.new("RGB", (16, 16), "blue")],
            duration=100, loop=0)
        self.reject(output.getvalue())
        # Synthetic VP8L header claiming 16384x16384, rejected before decoder.
        oversized = b"VP8L" + struct.pack("<I", 5) + b"\x2f" + struct.pack("<I", 0x0fffffff) + b"\x00"
        self.reject(b"RIFF" + struct.pack("<I", 4 + len(oversized)) + b"WEBP" + oversized)

    def test_truncated_jpeg(self):
        data = make_image("JPEG", size=(128, 128))
        self.reject(data[:-30])


if __name__ == "__main__":
    unittest.main()
