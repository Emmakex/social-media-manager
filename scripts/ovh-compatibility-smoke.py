# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
"""Real owner OAuth smoke through one loopback gateway only. Never calls a provider."""
import base64,hashlib,http.client,http.cookiejar,json,os,pathlib,re,secrets,stat,sys
import urllib.error,urllib.parse,urllib.request
from html.parser import HTMLParser
ORIGIN="https://social.kairoseth.com"
HOST="social.kairoseth.com"
RESOURCE=ORIGIN+"/mcp"
ISSUER=ORIGIN+"/realms/smm"
ENDPOINT=ISSUER+"/protocol/openid-connect/"
SCOPES={"social:read","social:media:ingest"}
STAGE="CONFIG"
def require(v,label):
    global STAGE
    STAGE=label
    if not v:raise ValueError(label)
def private(root,name):
    fd=os.open(root/name,os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK)
    with os.fdopen(fd,"rb") as f:
        s=os.fstat(f.fileno())
        require(stat.S_ISREG(s.st_mode) and s.st_uid==os.getuid() and not s.st_mode&0o077 and s.st_size<=16384,"PRIVATE_CONFIG_FILE")
        return json.loads(f.read(16385))
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a,**kw):return None
class LocalGateway(urllib.request.HTTPSHandler):
    def __init__(self,port):super().__init__();self.port=port
    def https_open(self,req):
        return self.do_open(lambda host,**kw:http.client.HTTPConnection("127.0.0.1",self.port,timeout=15),req)
class Form(HTMLParser):
    action=None
    def handle_starttag(self,tag,attrs):
        d=dict(attrs)
        if tag=="form" and d.get("id")=="kc-form-login":self.action=d.get("action")
def run(port):
    global STAGE
    require(1<=port<=65535 and os.getuid()!=0,"LOCAL_OPERATOR")
    root=pathlib.Path.home()/".smm-public-connection"
    st=root.lstat()
    require(stat.S_ISDIR(st.st_mode) and st.st_uid==os.getuid() and not st.st_mode&0o077 and root.resolve()==root,"PRIVATE_CONFIG_DIRECTORY")
    plan=private(root,"plan.json");rp=private(root,"chatgpt-client.json");owner=private(root,"owner-login.json")
    callback=plan.get("redirectUri")
    require(plan.get("resource")==RESOURCE and plan.get("issuer")==ISSUER and plan.get("clientId")==rp.get("clientId")=="smm-chatgpt" and rp.get("redirectUri")==callback and isinstance(callback,str) and re.fullmatch(r"https://chatgpt\.com/connector/oauth/[A-Za-z0-9_-]+",callback) and re.fullmatch(r"[a-f0-9]{64}",rp.get("clientSecret","")) and owner.get("username")=="smm-owner","EXACT_CONNECTOR_BINDING")
    basic="Basic "+base64.b64encode(":".join(urllib.parse.quote_plus(v,safe="") for v in (rp["clientId"],rp["clientSecret"])).encode()).decode()
    def session():return urllib.request.build_opener(urllib.request.ProxyHandler({}),LocalGateway(port),urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()),NoRedirect())
    def send(op,url,fields=None,auth=False):
        u=urllib.parse.urlsplit(url)
        require(u.scheme=="https" and u.netloc==HOST and not u.fragment and u.path in ("/.well-known/oauth-protected-resource/mcp","/.well-known/oauth-authorization-server/realms/smm","/realms/smm/.well-known/openid-configuration","/realms/smm/protocol/openid-connect/auth","/realms/smm/protocol/openid-connect/token","/realms/smm/protocol/openid-connect/revoke","/realms/smm/login-actions/authenticate"),"FIXED_LOCAL_ROUTE")
        h={"Host":HOST}
        if auth:h["Authorization"]=basic
        req=urllib.request.Request(url,data=urllib.parse.urlencode(fields).encode() if fields is not None else None,headers=h)
        try:res=op.open(req,timeout=15)
        except urllib.error.HTTPError as e:res=e
        with res:
            b=res.read(262145)
            require(len(b)<=262144,"OAUTH_RESPONSE_LIMIT")
            return res.status,res.headers,b
    def rpc(token,method,params):
        c=http.client.HTTPConnection("127.0.0.1",port,timeout=15)
        h={"Host":HOST,"Content-Type":"application/json","Accept":"application/json, text/event-stream","MCP-Protocol-Version":"2025-03-26","Authorization":"Bearer "+token}
        try:
            c.request("POST","/mcp",json.dumps(dict(jsonrpc="2.0",id=1,method=method,params=params)),h)
            r=c.getresponse();data=r.read(262145)
            require(len(data)<=262144,"MCP_RESPONSE_LIMIT")
            if r.status!=200:return r.status,None
            if "text/event-stream" in (r.getheader("Content-Type") or ""):
                messages=[json.loads(line[5:].strip()) for line in data.decode().splitlines() if line.startswith("data:")]
                require(len(messages)==1,"MCP_EVENT_COUNT")
                return r.status,messages[0]
            return r.status,json.loads(data)
        finally:c.close()
    for path in ("/.well-known/oauth-protected-resource/mcp","/.well-known/oauth-authorization-server/realms/smm"):
        status,_,body=send(session(),ORIGIN+path)
        require(status==200 and SCOPES.issubset(set(json.loads(body)["scopes_supported"])),"RETAINED_GRANT_METADATA")
    print("RETAINED_GRANT_METADATA_OK",flush=True)
    browser=session()
    verifier=secrets.token_urlsafe(48);state=secrets.token_hex(24)
    query=urllib.parse.urlencode(dict(client_id=rp["clientId"],response_type="code",redirect_uri=callback,scope="social:read social:media:ingest",state=state,response_mode="query",code_challenge=base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("="),code_challenge_method="S256",resource=RESOURCE,ui_locales="es-ES"))
    status,h,body=send(browser,ENDPOINT+"auth?"+query)
    require(status==200,"RETAINED_GRANT_LOGIN_PAGE")
    form=Form();form.feed(body.decode())
    require(bool(form.action),"OWNER_LOGIN_FORM")
    status,h,_=send(browser,urllib.parse.urljoin(ISSUER+"/",form.action),dict(username=owner["username"],password=owner["password"],credentialId=""))
    require(status in (301,302,303,307,308),"OWNER_LOGIN")
    loc=urllib.parse.urlsplit(h["Location"]);cb=urllib.parse.urlsplit(callback);q=urllib.parse.parse_qs(loc.query)
    require((loc.scheme,loc.netloc,loc.path)==(cb.scheme,cb.netloc,cb.path) and not loc.fragment and q.get("state")==[state] and len(q.get("code",[]))==1,"EXACT_CALLBACK_NO_EXTERNAL_CONTACT")
    status,_,body=send(session(),ENDPOINT+"token",dict(grant_type="authorization_code",client_id=rp["clientId"],code=q["code"][0],code_verifier=verifier,redirect_uri=callback,resource=RESOURCE),True)
    require(status==200,"CODE_EXCHANGE")
    tokens=json.loads(body)
    refresh=tokens.get("refresh_token")
    try:
        require(set(tokens.get("scope","").split(" "))==SCOPES and bool(refresh),"EXACT_ISSUED_SCOPE")
        print("REAL_OWNER_OAUTH_OK",flush=True)
        def verify(token):
            status,msg=rpc(token,"tools/list",{})
            require(status==200 and [x["name"] for x in msg["result"]["tools"]]==["social_get_status"],"EXACT_STATUS_ONLY_DISCOVERY")
            status,msg=rpc(token,"tools/call",dict(name="social_get_status",arguments={}))
            require(status==200 and msg["result"]["structuredContent"]==dict(service="social-media-manager",mode="connection-check",publicationEnabled=False),"AUTHENTICATED_STATUS")
        verify(tokens["access_token"])
        status,_,body=send(session(),ENDPOINT+"token",dict(grant_type="refresh_token",client_id=rp["clientId"],refresh_token=refresh,resource=RESOURCE),True)
        require(status==200,"FRESH_GRANT_REFRESH")
        tokens=json.loads(body);refresh=tokens.get("refresh_token")
        require(set(tokens.get("scope","").split(" "))==SCOPES and bool(refresh),"REFRESH_SCOPE_UNCHANGED")
        verify(tokens["access_token"])
        print("REAL_RETAINED_GRANT_STATUS_ONLY_OK",flush=True)
    finally:
        if isinstance(refresh,str) and refresh:
            prior=STAGE
            status,_,_=send(session(),ENDPOINT+"revoke",dict(token=refresh,token_type_hint="refresh_token"),True)
            require(status==200,"SMOKE_REFRESH_REVOKED")
            STAGE=prior
            print("SMOKE_REFRESH_REVOKED",flush=True)
    print("NO_EXTERNAL_CALLBACK_NO_PROVIDER_CALL",flush=True)
if __name__=="__main__":
    try:
        require(len(sys.argv)==2,"USAGE")
        run(int(sys.argv[1]))
    except Exception as e:
        print("SMM_COMPATIBILITY_SMOKE_FAILED",STAGE,type(e).__name__,file=sys.stderr)
        sys.exit(1)
