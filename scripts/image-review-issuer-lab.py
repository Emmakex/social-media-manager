# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
"""Disposable real Keycloak image-review authorization-code fixture. CI only."""
import base64
import hashlib
import http.cookiejar
import json
import os
from pathlib import Path
import secrets
import ssl
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
from html.parser import HTMLParser

if os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted" or os.environ.get("SMM_IMAGE_ISSUER_LAB") != "1":
    raise SystemExit("disposable CI issuer required")
ROOT = Path(os.environ["LAB_DIR"]).resolve(strict=True)
ISSUER = "https://localhost:18443/realms/smm-review"
RESOURCE = "https://image-review.example.test/mcp"
CLIENT = "smm-image-review-lab"
OTHER = "smm-other-review-lab"
CALLBACK = "https://chatgpt.com/connector/oauth/smm-image-ci-fixture"
SCOPES = ["social:read", "social:draft"]

def prepare():
    data = {"password": secrets.token_hex(32), "subject": str(uuid.uuid4()),
            "rpSecret": secrets.token_hex(32), "otherSecret": secrets.token_hex(32),
            "resourceSecret": secrets.token_hex(32)}
    def rp(name, secret):
        return {"clientId": name, "enabled": True, "protocol": "openid-connect",
                "publicClient": False, "clientAuthenticatorType": "client-secret", "secret": secret,
                "standardFlowEnabled": True, "directAccessGrantsEnabled": False,
                "implicitFlowEnabled": False, "serviceAccountsEnabled": False,
                "redirectUris": [CALLBACK], "webOrigins": [],
                "attributes": {"pkce.code.challenge.method": "S256"},
                "defaultClientScopes": [], "optionalClientScopes": SCOPES,
                "protocolMappers": [{"name": "subject-identity", "protocol": "openid-connect",
                    "protocolMapper": "oidc-sub-mapper", "config": {"access.token.claim": "true",
                    "introspection.token.claim": "true", "lightweight.claim": "false"}}]}
    realm = {"realm": "smm-review", "enabled": True, "sslRequired": "all",
             "registrationAllowed": False, "accessTokenLifespan": 180,
             "users": [{"id": data["subject"], "username": "synthetic-owner", "enabled": True,
                        "firstName": "Synthetic", "lastName": "Owner", "email": "owner@example.test",
                        "emailVerified": True, "requiredActions": [], "credentials": [{"type": "password",
                        "value": data["password"], "temporary": False}]}],
             "clientScopes": [
                 {"name": SCOPES[0], "protocol": "openid-connect", "attributes": {"include.in.token.scope": "true"},
                  "protocolMappers": [{"name": "resource-audience", "protocol": "openid-connect",
                    "protocolMapper": "oidc-audience-mapper", "config": {"included.client.audience": RESOURCE,
                    "access.token.claim": "true", "id.token.claim": "false", "introspection.token.claim": "true"}}]},
                 {"name": SCOPES[1], "protocol": "openid-connect", "attributes": {"include.in.token.scope": "true"}}],
             "clients": [rp(CLIENT, data["rpSecret"]), rp(OTHER, data["otherSecret"]),
                {"clientId": RESOURCE, "enabled": True, "protocol": "openid-connect", "publicClient": False,
                 "clientAuthenticatorType": "client-secret", "secret": data["resourceSecret"],
                 "standardFlowEnabled": False, "directAccessGrantsEnabled": False, "serviceAccountsEnabled": False,
                 "attributes": {"resource_url": RESOURCE}, "defaultClientScopes": [], "optionalClientScopes": []}]}
    for name, value in [("private.json", data), ("realm.json", realm)]:
        path = ROOT / name
        with path.open("x") as f:
            json.dump(value, f)
        path.chmod(0o600)

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

class LoginForm(HTMLParser):
    def __init__(self):
        super().__init__()
        self.action = None
    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        if tag == "form" and values.get("id") == "kc-form-login":
            self.action = values.get("action")

def verify():
    data = json.loads((ROOT / "private.json").read_text())
    context = ssl.create_default_context(cafile=str(ROOT / "tls.crt"))
    def session():
        return urllib.request.build_opener(urllib.request.ProxyHandler({}),
            urllib.request.HTTPSHandler(context=context),
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()), NoRedirect())
    def send(opener, url, fields=None, credentials=None):
        p = urllib.parse.urlsplit(url)
        assert p.scheme == "https" and p.netloc == "localhost:18443" and p.path.startswith("/realms/smm-review/") and not p.fragment, "nonlocal issuer URL"
        headers = {}
        if credentials:
            headers["Authorization"] = "Basic " + base64.b64encode((":".join(credentials)).encode()).decode()
        body = urllib.parse.urlencode(fields).encode() if fields is not None else None
        req = urllib.request.Request(url, data=body, headers=headers)
        try:
            res = opener.open(req, timeout=15)
        except urllib.error.HTTPError as error:
            res = error
        with res:
            content = res.read(262145)
            assert len(content) <= 262144, "issuer response too large"
            return res.status, res.headers, content.decode()
    status, _, text = send(session(), ISSUER + "/.well-known/openid-configuration")
    assert status == 200
    discovery = json.loads(text)
    assert discovery["issuer"] == ISSUER and "S256" in discovery["code_challenge_methods_supported"]
    auth = ISSUER + "/protocol/openid-connect/auth"
    token_url = ISSUER + "/protocol/openid-connect/token"
    introspection = ISSUER + "/protocol/openid-connect/token/introspect"
    revoke_url = ISSUER + "/protocol/openid-connect/revoke"
    for name, url in [("authorization_endpoint", auth), ("token_endpoint", token_url),
                      ("introspection_endpoint", introspection), ("revocation_endpoint", revoke_url)]:
        assert discovery[name] == url, "issuer metadata endpoint mismatch"

    def new_code(client, scopes):
        browser = session()
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        state = secrets.token_hex(24)
        params = dict(client_id=client, response_type="code", redirect_uri=CALLBACK,
                      scope=scopes, state=state, response_mode="query",
                      code_challenge=challenge, code_challenge_method="S256", resource=RESOURCE)
        status, headers, html = send(browser, auth + "?" + urllib.parse.urlencode(params))
        for _ in range(5):
            if status not in (301,302,303,307,308):
                break
            status, headers, html = send(browser, urllib.parse.urljoin(auth, headers["Location"]))
        assert status == 200, "login form not available"
        form = LoginForm()
        form.feed(html)
        assert form.action, "expected Keycloak login form"
        status, headers, html = send(browser, urllib.parse.urljoin(auth, form.action),
            {"username": "synthetic-owner", "password": data["password"], "credentialId": ""})
        for _ in range(5):
            assert status in (301,302,303,307,308), "authorization callback not reached"
            location = urllib.parse.urljoin(auth, headers["Location"])
            if location.startswith(CALLBACK + "?"):
                q = urllib.parse.parse_qs(urllib.parse.urlsplit(location).query)
                assert q.get("state") == [state] and len(q.get("code", [])) == 1 and "error" not in q
                return q["code"][0], verifier
            status, headers, html = send(browser, location)
        raise AssertionError("bounded callback not reached")

    def exchange(client, secret, code, verifier):
        status, _, body = send(session(), token_url, dict(grant_type="authorization_code",
            client_id=client, code=code, code_verifier=verifier, redirect_uri=CALLBACK, resource=RESOURCE), (client, secret))
        return status, json.loads(body)
    def issue(client, secret, scopes):
        code, verifier = new_code(client, scopes)
        status, result = exchange(client, secret, code, verifier)
        assert status == 200 and result.get("access_token") and result.get("refresh_token"), "confidential PKCE issuance failed"
        return result

    # Incorrect PKCE and confidential-client credentials must be rejected.
    code, verifier = new_code(CLIENT, " ".join(SCOPES))
    status, result = exchange(CLIENT, data["rpSecret"], code, secrets.token_urlsafe(48))
    assert status == 400 and result.get("error") == "invalid_grant", "wrong verifier accepted"
    code, verifier = new_code(CLIENT, " ".join(SCOPES))
    status, result = exchange(CLIENT, secrets.token_hex(32), code, verifier)
    assert status in (400,401) and result.get("error") in ("invalid_client","unauthorized_client"), "wrong client secret accepted"
    draft = issue(CLIENT, data["rpSecret"], " ".join(SCOPES))
    read = issue(CLIENT, data["rpSecret"], SCOPES[0])
    other = issue(OTHER, data["otherSecret"], " ".join(SCOPES))
    status, _, body = send(session(), token_url, dict(grant_type="refresh_token", client_id=CLIENT,
        refresh_token=draft["refresh_token"], resource=RESOURCE), (CLIENT, data["rpSecret"]))
    refreshed = json.loads(body)
    assert status == 200 and refreshed.get("access_token") and refreshed.get("refresh_token"), "refresh failed"
    print("IMAGE_REAL_ISSUER_PKCE_CONFIDENTIAL_AND_REFRESH_OK", flush=True)

    def check(mode, tokens):
        # Only private stdin; never place tokens in CLI arguments, logs or artifacts.
        payload = dict(mode=mode, tokens=tokens, endpoint=introspection, clientId=RESOURCE,
                       clientSecret=data["resourceSecret"], expectedSubject=data["subject"])
        subprocess.run(["node", "--experimental-strip-types", "scripts/image-review-issuer-check.ts"],
                       input=json.dumps(payload), text=True, check=True, timeout=45)
    check("active", {"draft": draft["access_token"], "read": read["access_token"],
                     "other": other["access_token"], "refreshed": refreshed["access_token"]})
    # Revoke the refreshed session using its refresh token; check actual introspection
    # and access denial, not merely the revocation endpoint's HTTP status.
    status, _, _ = send(session(), revoke_url, {"token": refreshed["refresh_token"],
        "token_type_hint": "refresh_token", "client_id": CLIENT}, (CLIENT, data["rpSecret"]))
    assert status == 200, "revocation endpoint failed"
    status, _, body = send(session(), token_url, dict(grant_type="refresh_token", client_id=CLIENT,
        refresh_token=refreshed["refresh_token"], resource=RESOURCE), (CLIENT, data["rpSecret"]))
    assert status == 400 and json.loads(body).get("error") == "invalid_grant", "revoked refresh accepted"
    check("revoked", {"revoked": refreshed["access_token"]})
    print("IMAGE_REAL_ISSUER_REVOCATION_CERTIFIED_NO_PUBLICATION", flush=True)

if __name__ == "__main__":
    try:
        {"prepare": prepare, "verify": verify}[sys.argv[1]]()
    except Exception as exc:
        # Never include issuer response bodies, passwords or token-bearing URLs.
        print("IMAGE ISSUER LAB FAILED:", type(exc).__name__,
              str(exc) if isinstance(exc, AssertionError) else "", file=sys.stderr)
        sys.exit(1)
