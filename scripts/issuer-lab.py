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
from confidential_client import confidential_client

ROOT = pathlib.Path(os.environ["LAB_DIR"])
ISSUER = "https://localhost:18443/realms/smm-lab"
RESOURCE = "https://social.example.test/mcp"
CONFIDENTIAL = os.environ.get("SMM_CONFIDENTIAL_CLIENT") == "1"
CALLBACK = "https://chatgpt.com/connector/oauth/smm-ci-fixture" if CONFIDENTIAL else "http://127.0.0.1:18444/callback"
RP = "smm-chatgpt" if CONFIDENTIAL else "smm-lab-rp"
RS = RESOURCE
OTHER = "smm-lab-unrelated"
SCOPE = "social:read"
STAGING = os.environ.get("SMM_STAGING_E2E") == "1"
REQUESTED_SCOPES = SCOPE + " social:draft" if STAGING and not CONFIDENTIAL else SCOPE

def prepare():
    data = {"password": secrets.token_hex(32), "clientSecret": secrets.token_hex(32), "otherSecret": secrets.token_hex(32), "subject": str(uuid.uuid4())}
    if CONFIDENTIAL:
        data["rpSecret"] = secrets.token_hex(32)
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
    if CONFIDENTIAL:
        realm["clients"][0] = confidential_client(CALLBACK, data["rpSecret"])
    if os.environ.get("SMM_PRIVATE_COMPOSE") == "1":
        password = secrets.token_hex(32)
        (ROOT / "postgres.env").write_text("POSTGRES_USER=smmidentity\nPOSTGRES_DB=smmidentity\nPOSTGRES_PASSWORD="+password+"\n")
        (ROOT / "keycloak.env").write_text("KC_DB_PASSWORD="+password+"\n")
        for name in ("postgres.env", "keycloak.env"):
            (ROOT / name).chmod(0o600)
    if STAGING:
        realm["clientScopes"].append({"name": "social:draft", "protocol": "openid-connect",
            "attributes": {"include.in.token.scope": "true"}})
        if not CONFIDENTIAL:
            realm["clients"][0]["optionalClientScopes"].append("social:draft")
        root_password = secrets.token_hex(32)
        db_password = secrets.token_hex(32)
        database = "smm_staging_ci"
        (ROOT / "mongo.env").write_text("MONGO_INITDB_ROOT_USERNAME=ciroot\nMONGO_INITDB_ROOT_PASSWORD=" + root_password + "\n")
        (ROOT / "mongo.env").chmod(0o600)
        (ROOT / "mongo-init.js").write_text("db.getSiblingDB(" + json.dumps(database) +
            ").createUser(" + json.dumps({"user":"smmci","pwd":db_password,"roles":[{"role":"readWrite","db":database}]}) + ");\n")
        (ROOT / "mongo-init.js").chmod(0o644)
        config = dict(resource=RESOURCE, issuer=ISSUER, endpoint=ISSUER+"/protocol/openid-connect/token/introspect",
            clientId=RS, clientSecret=data["clientSecret"], subject=data["subject"],
            actorId="synthetic-owner", workspaceId="synthetic-workspace",
            mongoUri="mongodb://smmci:"+db_password+"@127.0.0.1:27018/"+database,
            database=database, port=18080)
        (ROOT / "staging.json").write_text(json.dumps(config))
        (ROOT / "staging.json").chmod(0o600)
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
    def send(opener, url, fields=None, headers=None):
        # Only the disposable TLS origin is contacted. Callback is inspected, never followed.
        if not url.startswith(ISSUER + "/"):
            raise RuntimeError("unexpected issuer URL")
        body = urllib.parse.urlencode(fields).encode() if fields is not None else None
        req = urllib.request.Request(url, data=body, headers=headers or {})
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
    def reject_unknown(status, headers, body, state):
        """Recognize only explicit resource rejection; never accept an arbitrary HTTP error."""
        location = urllib.parse.urljoin(auth, headers.get("Location", ""))
        parsed = urllib.parse.urlsplit(location)
        callback = urllib.parse.urlsplit(CALLBACK)
        is_callback = (parsed.scheme, parsed.netloc, parsed.path) == (callback.scheme, callback.netloc, callback.path)
        q = urllib.parse.parse_qs(parsed.query)
        fragment = urllib.parse.parse_qs(parsed.fragment)
        if is_callback and ("code" in q or "code" in fragment):
            raise AssertionError("unknown authorization resource received a code")
        if status in (301,302,303,307,308) and is_callback:
            if q.get("error") == ["invalid_target"] and q.get("state") == [state]:
                return True
        content_type = headers.get("Content-Type", "").lower()
        if status == 400 and "application/json" in content_type:
            try:
                error = json.loads(body)
                if isinstance(error, dict) and error.get("error") == "invalid_target" and "code" not in error and "access_token" not in error:
                    return True
            except ValueError:
                pass
        if status == 400 and "text/html" in content_type:
            # Keycloak may render an error page rather than an OAuth redirect.
            # Require its documented specific error message, not merely a 400.
            form = LoginForm(); form.feed(body)
            if not form.action and ("The requested resource is invalid, missing, unknown, or malformed." in body or "invalid_target" in body):
                return True
        print("Unknown resource diagnostics:", json.dumps({
            "status": status, "callback": is_callback,
            "queryInvalidTarget": q.get("error") == ["invalid_target"],
            "fragmentInvalidTarget": fragment.get("error") == ["invalid_target"],
            "stateMatches": q.get("state") == [state],
            "html": "text/html" in content_type,
            "specificResourceError": "The requested resource is invalid, missing, unknown, or malformed." in body,
            "loginForm": 'id="kc-form-login"' in body
        }), flush=True)
        return False

    def new_code(resource=RESOURCE):
        browser = session()
        verifier = secrets.token_urlsafe(48)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
        state = secrets.token_hex(24)
        params = dict(client_id=RP, response_type="code", redirect_uri=CALLBACK, scope=REQUESTED_SCOPES,
                      state=state, response_mode="query", code_challenge=challenge, code_challenge_method="S256", resource=resource)
        status, headers, html = send(browser, auth + "?" + urllib.parse.urlencode(params))
        # Follow issuer-local redirects only, preserving the cookie jar.
        for _ in range(5):
            if status not in (301,302,303,307,308): break
            location = urllib.parse.urljoin(auth, headers["Location"])
            if location.startswith(CALLBACK + "?"): break
            status, headers, html = send(browser, location)
        if resource != RESOURCE:
            if reject_unknown(status, headers, html, state):
                return None
            # A login form is not success or rejection. Complete synthetic login
            # to determine whether the issuer rejects the request or grants a code.
            if status != 200:
                raise AssertionError("unknown resource not explicitly rejected at authorization")
        assert status == 200, "login form not available"
        form = LoginForm(); form.feed(html)
        assert form.action, "expected Keycloak login form"
        status, headers, html = send(browser, urllib.parse.urljoin(auth, form.action),
                                   {"username": "synthetic-owner", "password": data["password"], "credentialId": ""})
        for _ in range(5):
            if resource != RESOURCE and reject_unknown(status, headers, html, state): return None
            assert status in (301,302,303,307,308), "authorization callback not reached"
            location = urllib.parse.urljoin(auth, headers["Location"])
            if location.startswith(CALLBACK + "?"): break
            status, headers, html = send(browser, location)
        if resource != RESOURCE:
            if reject_unknown(status, headers, html, state): return None
            raise AssertionError("unknown resource not explicitly rejected after login")
        assert location.startswith(CALLBACK + "?")
        q = urllib.parse.parse_qs(urllib.parse.urlparse(location).query)
        assert q.get("state") == [state] and "code" in q, "authorization code missing"
        return q["code"][0], verifier
    def client_headers(secret=None):
        if not CONFIDENTIAL: return {}
        return {"Authorization": "Basic "+base64.b64encode((RP+":"+(secret if secret is not None else data["rpSecret"])).encode()).decode()}
    def exchange(code, verifier, resource=RESOURCE, secret=None):
        status, _, body = send(session(), token_url, dict(grant_type="authorization_code",
            client_id=RP, code=code, code_verifier=verifier, redirect_uri=CALLBACK, resource=resource), client_headers(secret))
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
    print("PASS: real issuer token accepted by MCP resource policy; apply denied", flush=True)
    if CONFIDENTIAL:
        subprocess.run(["node", "--experimental-strip-types", "scripts/confidential-connection-check.ts"],
                       input=json.dumps(input_data), text=True, check=True)
        code, verifier = new_code()
        status, rejected = exchange(code, verifier, secret=secrets.token_hex(32))
        assert status in (400,401) and rejected.get("error") in ("invalid_client","unauthorized_client"), "wrong client secret not rejected"
        print("PASS: wrong confidential client secret rejected")
        assert result.get("refresh_token"), "refresh token missing"
        status, _, body = send(session(), token_url, dict(grant_type="refresh_token",client_id=RP,
            refresh_token=result["refresh_token"],resource=RESOURCE),client_headers())
        refreshed=json.loads(body)
        assert status==200 and refreshed.get("access_token"), "refresh failed"
        input_data["token"]=refreshed["access_token"]
        subprocess.run(["node", "--experimental-strip-types", "scripts/confidential-connection-check.ts"],
                       input=json.dumps(input_data), text=True, check=True)
        print("PASS: refreshed confidential token accepted by read-only MCP")
    elif STAGING:
        subprocess.run(["node", "--experimental-strip-types", "scripts/staging-e2e-check.ts"],
                       input=json.dumps({"token": result["access_token"]}), text=True, check=True)
    code, verifier = new_code()
    status, result = exchange(code, secrets.token_urlsafe(48))
    assert status == 400 and result.get("error") == "invalid_grant", "wrong PKCE verifier not rejected"
    print("PASS: wrong PKCE verifier rejected")
    code, verifier = new_code()
    status, result = exchange(code, verifier, "https://other.example.test/mcp")
    assert status == 400 and result.get("error") == "invalid_target", "wrong token-exchange resource not rejected"
    print("PASS: wrong token-exchange resource rejected")
    new_code("https://other.example.test/mcp")
    print("PASS: unknown authorization resource rejected at protected ingress")
    base = dict(client_id=RP, response_type="code", redirect_uri=CALLBACK, scope=SCOPE,
                state=secrets.token_hex(24), code_challenge_method="S256", code_challenge="a"*43)
    for pairs in [list(base.items()), list(base.items())+[("resource",RESOURCE),("resource",RESOURCE)],
                  list(base.items())+[("resource",RESOURCE),("request_uri","urn:example:request")]]:
        status, _, body = send(session(), auth+"?"+urllib.parse.urlencode(pairs))
        assert status == 400 and json.loads(body).get("error") in ("invalid_target","invalid_request"), "ingress accepted ambiguous request"
    print("PASS: missing/duplicate resource and unsupported request indirection rejected")

if __name__ == "__main__":
    try:
        {"prepare": prepare, "verify": verify}[sys.argv[1]]()
    except Exception as exc:
        # Never echo HTTP response bodies or tokens.
        print("ISSUER LAB FAILED:", type(exc).__name__, str(exc) if isinstance(exc, AssertionError) else "", file=sys.stderr)
        sys.exit(1)
