# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
"""Generate a confidential OAuth client with an exact ChatGPT callback.
No registration, network calls or persistent changes in this module.
"""
import re
from urllib.parse import urlsplit

def validate_callback(value):
    p = urlsplit(value)
    if (p.scheme != "https" or p.netloc != "chatgpt.com"
        or p.query or p.fragment or not re.fullmatch(r"/connector/oauth/(?:[A-Za-z0-9_-]+)?", p.path)
        or value != "https://chatgpt.com" + p.path):
        raise ValueError("invalid exact ChatGPT callback")
    return value

def confidential_client(callback, secret):
    validate_callback(callback)
    if not re.fullmatch(r"[a-f0-9]{64}", secret):
        raise ValueError("invalid generated secret")
    return {
        "clientId": "smm-chatgpt", "enabled": True, "protocol": "openid-connect",
        "publicClient": False, "clientAuthenticatorType": "client-secret", "secret": secret,
        "standardFlowEnabled": True, "directAccessGrantsEnabled": False,
        "implicitFlowEnabled": False, "serviceAccountsEnabled": False,
        "redirectUris": [callback], "webOrigins": [],
        "attributes": {"pkce.code.challenge.method": "S256"},
        "defaultClientScopes": [], "optionalClientScopes": ["social:read"],
        "protocolMappers": [{"name": "subject-identity", "protocol": "openid-connect",
            "protocolMapper": "oidc-sub-mapper", "config": {
                "access.token.claim": "true", "introspection.token.claim": "true",
                "lightweight.claim": "false"}}]
    }
