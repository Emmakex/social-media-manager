# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import json
import pathlib
import stat
import sys
import tempfile
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / "scripts"))
from public_realm_config import make_package, public_plan, write_private_package, RESOURCE, ISSUER

CALLBACK = "https://chatgpt.com/connector/oauth/smm-ci-fixture"

class PublicRealmConfigTest(unittest.TestCase):
    def test_exact_callback_and_read_only(self):
        plan = public_plan(CALLBACK)
        self.assertEqual(plan["redirectUri"], CALLBACK)
        self.assertEqual(plan["scope"], "social:read")
        self.assertFalse(plan["publicationEnabled"])
        for invalid in ("https://chatgpt.com/connector/oauth/", CALLBACK+"*", CALLBACK+"?x=1",
                        CALLBACK+"/", "https://evil.example/connector/oauth/smm-ci-fixture"):
            with self.assertRaises(ValueError):
                public_plan(invalid)

    def test_distinct_secrets_and_owner_binding(self):
        p = make_package(CALLBACK)
        r = p["smm-realm.json"]
        self.assertEqual(r["realm"], "smm")
        self.assertEqual(r["attributes"]["frontendUrl"], "https://social.kairoseth.com")
        self.assertFalse(r["registrationAllowed"])
        self.assertTrue(r["bruteForceProtected"])
        self.assertEqual(len(r["users"]), 1)
        self.assertEqual(r["users"][0]["id"], p["resource.json"]["subject"])
        self.assertEqual(p["resource.json"]["issuer"], ISSUER)
        self.assertEqual(r["clients"][0]["redirectUris"], [CALLBACK])
        self.assertEqual(r["clients"][0]["optionalClientScopes"], ["social:read"])
        self.assertFalse(r["clients"][0]["publicClient"])
        self.assertFalse(r["clients"][0]["directAccessGrantsEnabled"])
        self.assertFalse(r["clients"][0]["serviceAccountsEnabled"])
        self.assertEqual(r["clients"][1]["clientId"], RESOURCE)
        self.assertEqual(r["clients"][1]["attributes"]["resource_url"], RESOURCE)
        self.assertFalse(r["clients"][1]["standardFlowEnabled"])
        self.assertEqual(r["clients"][0]["secret"], p["chatgpt-client.json"]["clientSecret"])
        self.assertEqual(r["clients"][1]["secret"], p["resource.json"]["clientSecret"])
        self.assertNotEqual(r["clients"][0]["secret"], r["clients"][1]["secret"])
        self.assertNotEqual(p["owner-login.json"]["password"], r["clients"][0]["secret"])

    def test_private_files_and_no_overwrite(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = pathlib.Path(tmp) / "private"
            write_private_package(root, CALLBACK)
            self.assertEqual(stat.S_IMODE(root.stat().st_mode), 0o700)
            for path in root.iterdir():
                self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
                json.loads(path.read_text())
            initial = (root / "chatgpt-client.json").read_bytes()
            with self.assertRaises(FileExistsError):
                write_private_package(root, CALLBACK)
            self.assertEqual((root / "chatgpt-client.json").read_bytes(), initial)

if __name__ == "__main__":
    unittest.main()
