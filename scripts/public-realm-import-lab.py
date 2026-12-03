# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
"""Verify actual generated realm with local TLS; never contact the public domain or callback."""
import base64
import hashlib
import http.client
import http.cookiejar
import json
import os
import pathlib
import secrets
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
from html.parser import HTMLParser
from public_realm_config import write_private_package, ORIGIN, ISSUER, RESOURCE, CLIENT

ROOT = pathlib.Path(os.environ["LAB_DIR"])
FIXTURE = ROOT / "public-fixture"
CALLBACK = "https://chatgpt.com/connector/oauth/smm-ci-fixture"
assert os.environ.get("GITHUB_ACTIONS") == "true"
assert os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted"

class LocalTLS(urllib.request.HTTPSHandler):
    def https_open(self, req):
        # Backend TLS and Host both use the verified private hostname.
        # The public URL is retained by the cookie jar; realm frontendUrl must supply external metadata.
        return self.do_open(lambda host, **kw: http.client.HTTPSConnection(
            "localhost", 18445, **kw), req, context=self._context)

class LocalGateway(urllib.request.HTTPSHandler):
    def https_open(self, req):
        return self.do_open(lambda host, **kw: http.client.HTTPConnection('127.0.0.1',18081), req)

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

class Form(HTMLParser):
    def __init__(self):
        super().__init__()
        self.action = None
    def handle_starttag(self, tag, attrs):
        d = dict(attrs)
        if tag == "form" and d.get("id") == "kc-form-login":
            self.action = d.get("action")

def verify(gateway=False):
    owner = json.loads((FIXTURE / "owner-login.json").read_text())
    rp = json.loads((FIXTURE / "chatgpt-client.json").read_text())
    rs = json.loads((FIXTURE / "resource.json").read_text())
    context = ssl.create_default_context(cafile=str(ROOT / "tls.crt"))
    def session(direct=False):
        handler = LocalGateway() if gateway and not direct else LocalTLS(context=context)
        return urllib.request.build_opener(urllib.request.ProxyHandler({}), handler,
            urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()), NoRedirect())
    def send(op, url, fields=None, credentials=None, direct=False):
        parsed = urllib.parse.urlsplit(url)
        assert parsed.scheme == "https" and parsed.netloc == "social.kairoseth.com" and parsed.path.startswith("/realms/smm/")
        headers = {"Host": "localhost:18443" if not gateway or direct else "social.kairoseth.com"}
        if credentials:
            # OAuth client_secret_basic form-encodes each credential before joining.
            # In particular the resource client ID is an HTTPS URI containing a colon.
            encoded = ":".join(urllib.parse.quote_plus(value, safe="") for value in credentials)
            headers["Authorization"] = "Basic "+base64.b64encode(encoded.encode("ascii")).decode()
        request = urllib.request.Request(url, data=urllib.parse.urlencode(fields).encode() if fields is not None else None, headers=headers)
        try:
            with op.open(request, timeout=15) as res:
                return res.status, res.headers, res.read(262144).decode()
        except urllib.error.HTTPError as res:
            with res:
                return res.code, res.headers, res.read(262144).decode()
    op = session()
    status, _, body = send(op, ISSUER+"/.well-known/openid-configuration")
    print("Public realm discovery diagnostics:", json.dumps({"httpStatus":status,"jsonContentType":"application/json" in _.get("Content-Type","").lower()}),flush=True)
    assert status == 200, "public realm discovery HTTP "+str(status)
    meta = json.loads(body)
    print("Public metadata checks:",json.dumps({"issuerMatches":meta.get("issuer")==ISSUER,"localhostIssuer":str(meta.get("issuer","")).startswith("https://localhost:"),"s256":"S256" in meta.get("code_challenge_methods_supported",[])}),flush=True)
    assert meta["issuer"] == ISSUER, "public realm issuer mismatch"
    for field, suffix in (("authorization_endpoint","auth"),("token_endpoint","token"),
                          ("introspection_endpoint","token/introspect"),("revocation_endpoint","revoke")):
        assert meta[field] == ISSUER+"/protocol/openid-connect/"+suffix, "public endpoint mismatch: "+field
    print("PASS: generated realm advertises exact public issuer and endpoints", flush=True)
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    state = secrets.token_hex(24)
    params = dict(client_id=CLIENT,response_type="code",redirect_uri=CALLBACK,scope="social:read",
                  state=state,response_mode="query",code_challenge=challenge,code_challenge_method="S256",resource=RESOURCE)
    if gateway:
        params["ui_locales"] = "es-ES"
    status, headers, body = send(op, meta["authorization_endpoint"]+"?"+urllib.parse.urlencode(params))
    assert status == 200, "login form not available"
    form = Form()
    form.feed(body)
    assert form.action, "missing owner login form"
    status, headers, _ = send(op, urllib.parse.urljoin(ISSUER+"/",form.action),
        {"username":owner["username"],"password":owner["password"],"credentialId":""})
    assert status in (301,302,303,307,308), "owner login HTTP "+str(status)
    loc = urllib.parse.urlsplit(headers["Location"])
    cb = urllib.parse.urlsplit(CALLBACK)
    assert (loc.scheme,loc.netloc,loc.path)==(cb.scheme,cb.netloc,cb.path), "exact callback mismatch"
    q = urllib.parse.parse_qs(loc.query)
    assert q.get("state")==[state] and len(q.get("code",[]))==1, "callback state/code mismatch"
    status, _, body = send(session(),meta["token_endpoint"],dict(grant_type="authorization_code",
        client_id=CLIENT,code=q["code"][0],code_verifier=verifier,redirect_uri=CALLBACK,resource=RESOURCE),
        (CLIENT,rp["clientSecret"]))
    assert status==200, "token exchange failed"
    tokens=json.loads(body)
    def inspect(token):
        status, _, body = send(session(True),meta["introspection_endpoint"],{"token":token},(rs["clientId"],rs["clientSecret"]),direct=True)
        assert status==200, "introspection HTTP "+str(status)
        c=json.loads(body)
        aud=c.get("aud")
        assert c.get("active") is True and c.get("iss")==ISSUER and c.get("sub")==rs["subject"], "token active/issuer/subject mismatch"
        assert aud==RESOURCE or aud==[RESOURCE], "token audience mismatch"
        assert "social:read" in c.get("scope","").split() and "social:apply" not in c.get("scope","").split(), "token scope mismatch"
    inspect(tokens["access_token"])
    if gateway:
        def rpc(message,token=None):
            c=http.client.HTTPConnection("127.0.0.1",18081,timeout=10)
            headers={"Host":"social.kairoseth.com","Content-Type":"application/json","Accept":"application/json, text/event-stream","MCP-Protocol-Version":"2025-11-25"}
            if token: headers["Authorization"]="Bearer "+token
            c.request("POST","/mcp",json.dumps(message),headers)
            r=c.getresponse(); status=r.status; data=r.read(65536); c.close()
            return status,json.loads(data)
        call={"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"social_get_status","arguments":{}}}
        assert rpc(call)[0]==401, "anonymous MCP not blocked"
        status, result=rpc(call,tokens["access_token"])
        assert status==200 and result["result"]["structuredContent"]["publicationEnabled"] is False, "status tool failed"
        call["params"]["name"]="social_apply_publish"
        assert rpc(call,tokens["access_token"])[0]==403, "publication not blocked"
        for path in ["/admin","/realms/smm-lab/.well-known/openid-configuration","/realms/smm/protocol/openid-connect/token/introspect"]:
            c=http.client.HTTPConnection("127.0.0.1",18081,timeout=5)
            c.request("GET",path,headers={"Host":"social.kairoseth.com"})
            r=c.getresponse(); assert r.status==404; r.read(); c.close()
        print("PASS: public-shaped gateway authenticates status and blocks publication, admin, private realm and introspection",flush=True)
    print("PASS: generated owner and confidential client issue resource-bound read token",flush=True)
    status, _, body = send(session(),meta["token_endpoint"],dict(grant_type="refresh_token",client_id=CLIENT,
        refresh_token=tokens["refresh_token"],resource=RESOURCE),(CLIENT,rp["clientSecret"]))
    assert status==200, "refresh failed"
    refreshed=json.loads(body)
    inspect(refreshed["access_token"])
    status, _, _ = send(session(),meta["revocation_endpoint"],
        {"token":refreshed["refresh_token"],"token_type_hint":"refresh_token"},(CLIENT,rp["clientSecret"]))
    assert status==200, "revocation failed"
    status, _, body = send(session(),meta["token_endpoint"],dict(grant_type="refresh_token",client_id=CLIENT,
        refresh_token=refreshed["refresh_token"],resource=RESOURCE),(CLIENT,rp["clientSecret"]))
    assert status==400 and json.loads(body).get("error")=="invalid_grant", "revoked refresh token accepted"
    print("PASS: generated realm refresh succeeds and revoked refresh token cannot be reused",flush=True)

if __name__=="__main__":
    try:
        if sys.argv[1]=="prepare":
            write_private_package(FIXTURE,CALLBACK)
            (FIXTURE/"smm-realm.json").chmod(0o644)
        elif sys.argv[1] in ("verify","gateway"):
            verify(sys.argv[1]=="gateway")
        else:
            raise ValueError()
    except Exception as exc:
        print("PUBLIC REALM LAB FAILED:",type(exc).__name__,str(exc) if isinstance(exc,AssertionError) else "",file=sys.stderr)
        sys.exit(1)
