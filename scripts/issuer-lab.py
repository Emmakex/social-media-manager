# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
"""Disposable HTTPS authorization-code/PKCE laboratory, no real accounts."""
import base64
import hashlib
import http.cookiejar
import json
import os
import pathlib
import secrets
import ssl
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
from html.parser import HTMLParser

ROOT = pathlib.Path(os.environ["LAB_DIR"])
ISSUER = "https://localhost:18443/realms/smm-lab"
RESOURCE = "https://social.example.test/mcp"
CALLBACK = "http://127.0.0.1:18444/callback"
RP = "smm-lab-rp"
RS = RESOURCE
OTHER = "smm-lab-unrelated"
SCOPE = "social:read"

def prepare():
    data = {"password": secrets.token_hex(32), "clientSecret": secrets.token_hex(32), "otherSecret": secrets.token_hex(32), "subject": str(uuid.uuid4())}
    (ROOT / "private.json").write_text(json.dumps(data))
    (ROOT / "private.json").chmod(0o600)
    realm = {
        "realm": "smm-lab", "enabled": True, "sslRequired": "all",
        "registrationAllowed": False, "accessTokenLifespan": 120,
        "users": [{"id": data["subject"], "username": "synthetic-owner", "enabled": True,
                   "firstName": "Synthetic", "lastName": "Owner", "email": "owner@example.test",
                   "emailVerified": True, "requiredActions": [],
                   "credentials": [{"type": "password", "value": data["password"], "temporary": False}]}],
        "clientScopes": [{
            "name": SCOPE, "protocol": "openid-connect",
            "attributes": {"include.in.token.scope": "true"},
            "protocolMappers": [{"name": "resource-audience", "protocol": "openid-connect",
                "protocolMapper": "oidc-audience-mapper",
                "config": {"included.client.audience": RS, "access.token.claim": "true",
                           "id.token.claim": "false", "introspection.token.claim": "true"}}]
        }],
        "clients": [
            {"clientId": RP, "enabled": True, "protocol": "openid-connect", "publicClient": True,
             "standardFlowEnabled": True, "directAccessGrantsEnabled": False,
             "implicitFlowEnabled": False, "redirectUris": [CALLBACK],
             "attributes": {"pkce.code.challenge.method": "S256"},
             "defaultClientScopes": [], "optionalClientScopes": [SCOPE],
             "protocolMappers": [{"name": "subject-identity", "protocol": "openid-connect",
                 "protocolMapper": "oidc-sub-mapper",
                 "config": {"access.token.claim": "true", "introspection.token.claim": "true",
                            "lightweight.claim": "false"}}]},
            {"clientId": RS, "enabled": True, "protocol": "openid-connect", "publicClient": False,
             "clientAuthenticatorType": "client-secret", "secret": data["clientSecret"],
             "standardFlowEnabled": False, "directAccessGrantsEnabled": False,
             "serviceAccountsEnabled": False, "attributes": {"resource_url": RESOURCE},
             "defaultClientScopes": [], "optionalClientScopes": []},
            {"clientId": OTHER, "enabled": True, "protocol": "openid-connect", "publicClient": False,
             "clientAuthenticatorType": "client-secret", "secret": data["otherSecret"],
             "standardFlowEnabled": False, "directAccessGrantsEnabled": False,
             "serviceAccountsEnabled": False, "defaultClientScopes": [], "optionalClientScopes": []}
        ]
    }
    (ROOT / "realm.json").write_text(json.dumps(realm))

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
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
        return urllib.request.build_opener(urllib.request.HTTPSHandler(context=context),
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()), NoRedirect())
    def send(opener, url, fields=None):
        # Only the disposable TLS origin is contacted. Callback is inspected, never followed.
        if not url.startswith(ISSUER + "/"):
            raise RuntimeError("unexpected issuer URL")
        body = urllib.parse.urlencode(fields).encode() if fields is not None else None
        req = urllib.request.Request(url, data=body)
        try:
            with opener.open(req, timeout=15) as res:
                return res.status, res.headers, res.read(262144).decode()
        except urllib.error.HTTPError as res:
            with res:
                return res.code, res.headers, res.read(262144).decode()
    op = session()
    status, _, body = send(op, ISSUER + "/.well-known/openid-configuration")
    assert status == 200
    discovery = json.loads(body)
    assert discovery["issuer"] == ISSUER
    assert "S256" in discovery["code_challenge_methods_supported"]
    auth = discovery["authorization_endpoint"]
    token_url = discovery["token_endpoint"]
    introspection = discovery["introspection_endpoint"]
    def new_code(resource=RESOURCE):
        browser = session()
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        state = secrets.token_hex(24)
        params = dict(client_id=RP, response_type="code", redirect_uri=CALLBACK, scope=SCOPE,
                      state=state, code_challenge=challenge, code_challenge_method="S256", resource=resource)
        status, headers, html = send(browser, auth + "?" + urllib.parse.urlencode(params))
        # Follow issuer-local redirects only, preserving the cookie jar.
        for _ in range(5):
            if status not in (301,302,303,307,308): break
            location = urllib.parse.urljoin(auth, headers["Location"])
            if location.startswith(CALLBACK + "?"): break
            status, headers, html = send(browser, location)
        if resource != RESOURCE:
            # Unknown target must be rejected, never produce an authorization code.
            if status in (301,302,303,307,308):
                location = headers.get("Location", "")
                q = urllib.parse.parse_qs(urllib.parse.urlparse(location).query)
                if location.startswith(CALLBACK + "?") and q.get("error") == ["invalid_target"]: return None
            if status == 400 and "invalid_target" in html: return None
            raise RuntimeError("issuer did not explicitly reject unknown resource")
        assert status == 200, "login form not available"
        form = LoginForm(); form.feed(html)
        assert form.action, "expected Keycloak login form"
        status, headers, _ = send(browser, urllib.parse.urljoin(auth, form.action),
                                   {"username": "synthetic-owner", "password": data["password"], "credentialId": ""})
        for _ in range(5):
            assert status in (301,302,303,307,308), "authorization callback not reached"
            location = urllib.parse.urljoin(auth, headers["Location"])
            if location.startswith(CALLBACK + "?"): break
            status, headers, _ = send(browser, location)
        assert location.startswith(CALLBACK + "?")
        q = urllib.parse.parse_qs(urllib.parse.urlparse(location).query)
        assert q.get("state") == [state] and "code" in q, "authorization code missing"
        return q["code"][0], verifier
    def exchange(code, verifier, resource=RESOURCE):
        status, _, body = send(session(), token_url, dict(grant_type="authorization_code",
            client_id=RP, code=code, code_verifier=verifier, redirect_uri=CALLBACK, resource=resource))
        return status, json.loads(body)
    code, verifier = new_code()
    status, result = exchange(code, verifier)
    assert status == 200 and result.get("access_token"), "valid PKCE exchange failed"
    # Token and confidential client secret travel only through a private subprocess pipe.
    input_data = dict(token=result["access_token"], endpoint=introspection, clientId=RS,
                      clientSecret=data["clientSecret"], issuer=ISSUER, resource=RESOURCE,
                      otherClientId=OTHER, otherClientSecret=data["otherSecret"],
                      expectedSubject=data["subject"])
    subprocess.run(["node", "--experimental-strip-types", "scripts/issuer-policy-check.ts"],
                   input=json.dumps(input_data), text=True, check=True)
    print("PASS: real issuer token accepted by MCP resource policy; apply denied")
    code, verifier = new_code()
    status, result = exchange(code, secrets.token_urlsafe(48))
    assert status == 400 and result.get("error") == "invalid_grant", "wrong PKCE verifier not rejected"
    print("PASS: wrong PKCE verifier rejected")
    code, verifier = new_code()
    status, result = exchange(code, verifier, "https://other.example.test/mcp")
    assert status == 400 and result.get("error") == "invalid_target", "wrong token-exchange resource not rejected"
    print("PASS: wrong token-exchange resource rejected")
    new_code("https://other.example.test/mcp")
    print("PASS: unknown authorization resource rejected")

if __name__ == "__main__":
    try:
        {"prepare": prepare, "verify": verify}[sys.argv[1]]()
    except Exception as exc:
        # Never echo HTTP response bodies or tokens.
        print("ISSUER LAB FAILED:", type(exc).__name__, str(exc) if isinstance(exc, AssertionError) else "", file=sys.stderr)
        sys.exit(1)
