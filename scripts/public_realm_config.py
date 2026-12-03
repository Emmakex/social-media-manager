# Copyright (c) 2026 Eduardo Yauri. All rights reserved.
"""Offline preparation only. Never imports a realm, starts a service or modifies Caddy."""
import argparse
import json
import os
import pathlib
import secrets
import sys
import uuid
from confidential_client import confidential_client, validate_callback

ORIGIN = "https://social.kairoseth.com"
REALM = "smm"
ISSUER = ORIGIN + "/realms/" + REALM
RESOURCE = ORIGIN + "/mcp"
CLIENT = "smm-chatgpt"

def validate_specific_callback(callback):
    validate_callback(callback)
    if callback == "https://chatgpt.com/connector/oauth/":
        raise ValueError("connector-specific callback required")
    return callback

def public_plan(callback):
    validate_specific_callback(callback)
    return {
        "realm": REALM, "issuer": ISSUER, "resource": RESOURCE,
        "clientId": CLIENT, "redirectUri": callback,
        "tokenAuthentication": "client_secret_basic",
        "scope": "social:read", "pkce": "S256", "publicationEnabled": False,
        "authorizationUrl": ISSUER + "/protocol/openid-connect/auth",
        "tokenUrl": ISSUER + "/protocol/openid-connect/token",
        "metadataUrl": ORIGIN + "/.well-known/oauth-protected-resource/mcp"
    }

def make_package(callback):
    plan = public_plan(callback)
    owner_id = str(uuid.uuid4())
    password = secrets.token_urlsafe(48)
    rp_secret = secrets.token_hex(32)
    rs_secret = secrets.token_hex(32)
    realm = {
        "realm": REALM, "enabled": True, "displayName": "Kairoseth Social Media Manager",
        "sslRequired": "all", "registrationAllowed": False, "resetPasswordAllowed": False,
        "loginWithEmailAllowed": False, "verifyEmail": False,
        "bruteForceProtected": True, "permanentLockout": False, "failureFactor": 5,
        "accessTokenLifespan": 300, "ssoSessionIdleTimeout": 1800, "ssoSessionMaxLifespan": 36000,
        "attributes": {"frontendUrl": ORIGIN},
        "users": [{"id": owner_id, "username": "smm-owner", "enabled": True,
                   "firstName": "Social Media", "lastName": "Owner",
                   "email": "smm-owner@example.invalid", "emailVerified": False,
                   "requiredActions": [], "credentials": [{"type": "password", "value": password, "temporary": False}]}],
        "clientScopes": [{
            "name": "social:read", "protocol": "openid-connect",
            "attributes": {"include.in.token.scope": "true"},
            "protocolMappers": [{"name": "resource-audience", "protocol": "openid-connect",
                "protocolMapper": "oidc-audience-mapper",
                "config": {"included.client.audience": RESOURCE, "access.token.claim": "true",
                           "id.token.claim": "false", "introspection.token.claim": "true"}}]
        }],
        "clients": [confidential_client(callback, rp_secret), {
            "clientId": RESOURCE, "enabled": True, "protocol": "openid-connect",
            "publicClient": False, "clientAuthenticatorType": "client-secret", "secret": rs_secret,
            "standardFlowEnabled": False, "directAccessGrantsEnabled": False,
            "implicitFlowEnabled": False, "serviceAccountsEnabled": False,
            "attributes": {"resource_url": RESOURCE},
            "defaultClientScopes": [], "optionalClientScopes": []
        }]
    }
    return {
        "smm-realm.json": realm,
        "chatgpt-client.json": {"clientId": CLIENT, "clientSecret": rp_secret, "redirectUri": callback},
        "owner-login.json": {"username": "smm-owner", "password": password},
        "resource.json": {"resource": RESOURCE, "issuer": ISSUER, "clientId": RESOURCE, "clientSecret": rs_secret,
                          "subject": owner_id, "actorId": "smm-owner", "workspaceId": "smm-owner-workspace"},
        "plan.json": plan
    }

def write_private_package(root, callback):
    package = make_package(callback)
    root = pathlib.Path(root)
    root.mkdir(mode=0o700, exist_ok=False)
    for name, value in package.items():
        fd = os.open(root / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as file:
            json.dump(value, file, indent=2)
            file.write("\n")
    return root

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["plan", "prepare"])
    parser.add_argument("--callback", required=True)
    args = parser.parse_args()
    validate_specific_callback(args.callback)
    if args.mode == "plan":
        print(json.dumps(public_plan(args.callback), indent=2))
        print("PUBLIC_REALM_PLAN_OK: no files or services changed")
        return
    if os.getuid() == 0:
        raise ValueError("run as unprivileged operator")
    os.umask(0o077)
    root = pathlib.Path.home() / ".smm-public-connection"
    write_private_package(root, args.callback)
    print("PUBLIC_REALM_PREPARED: private files created; no realm imported or public route enabled")

if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        # Keep credentials and connector identifiers out of diagnostics.
        print("PUBLIC_REALM_PREPARATION_FAILED:", type(exc).__name__, file=sys.stderr)
        sys.exit(1)
