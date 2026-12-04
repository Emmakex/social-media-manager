# Offline image normalization candidate

The worker accepts at most 5 MiB from stdin, only JPEG and static PNG, at most 16 million pixels. It validates PNG structure and CRC before decoding, rejects APNG, fully decodes supported inputs, applies EXIF orientation, and re-encodes from fresh pixels without copying source metadata. It returns a JSON header line followed by exact normalized bytes. JPEG is lossy; RGB conversion and ICC removal can alter color appearance. Review the normalized image, not the original. Reject output over the same byte limit.

Candidate dependency: Pillow 13.0.0 (MIT-CMU), published October 16, 2026. See https://pypi.org/project/pillow/13.0.0/ and https://pillow.readthedocs.io/en/stable/handbook/security.html . Before CI or production activation, pin the exact compatible wheel hash, review dependency and bundled native library advisories/licenses, and verify provenance. No dependency has been added to the existing Node runtime.

Run `python3 -m unittest discover -s media -p 'test_*.py'` in an isolated test environment with the reviewed dependency. Unit tests use generated JPEG/PNG fixtures, not customer data. This is a separate offline candidate, not an upload endpoint.

Production gates: dedicated unprivileged UID, filesystem and network isolation, read-only code, no secrets, bounded concurrency and quotas, parent-enforced deadline and output bound, exact header parsing and digest verification, integration with the private asset store, and test evidence. The internal resource limits alone are not a security sandbox. No production service or LinkedIn API is changed.
