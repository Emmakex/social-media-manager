# Privacy and consent release gate — Phase 4B

## Verified state (2026-12-03)

- Owner reports LinkedIn developer application created and the two initial products requested/configured. Actual scopes not verified against a live token.
- PR #22 merged, commit 5d9dd2bc6bf715508d2fac8ecfc0bb26cd14f9e3, exact tested tree 32a36ca8eb5d8f18264e062d4ebac5c476fe7d3b.
- Owner's OVH execution: LINKEDIN_MODULE_READY, typecheck passed and 54 local tests passed. No live LinkedIn account enrolled.
- Existing ChatGPT MCP status-only connection remains untouched.
- The Emmake privacy page https://emmake.com/politica-de-privacidad/ was reviewed and is a generic WordPress notice lacking LinkedIn-specific processing information.
- Official sources: https://www.linkedin.com/legal/l/api-terms-of-use sections 4.3–4.6 and 5.1–5.2; https://www.aepd.es/derechos-y-deberes/conoce-tus-derechos/derecho-de-informacion ; https://www.linkedin.com/help/linkedin/answer/a521848/ ; https://learn.microsoft.com/en-us/linkedin/shared/authentication/token-introspection .

## Required before real enrollment

1. Confirm legal controller and contact, actual hosting region and providers' roles/agreements/international transfer safeguards, retention of operational logs and backup exclusions. Do not commit private addresses, identity documents, tokens or secrets to this public repository.
2. Review and finalize privacy and user agreement drafts. Owner decision: host the notices on Emmake.com, not on social.kairoseth.com. Proposed dedicated WordPress pages: https://emmake.com/privacidad-social-media-manager/ and https://emmake.com/condiciones-social-media-manager/ (not deployed or confirmed). Use the existing Emmake site administration workflow, with draft review and explicit publication approval. Link the product notice from the corporate privacy policy if desired; do not overwrite unrelated legal content. Verify anonymous HTTPS responses and update the LinkedIn Developer Portal privacy policy URL to the finalized product notice. Keep the existing MCP/OAuth configuration unchanged.
3. Before generating or submitting a token, provide both notices and obtain affirmative, freely given consent. Suggested owner confirmation: "He leído la política de privacidad y las condiciones de Social Media Manager y autorizo exclusivamente la vinculación de mi perfil personal de LinkedIn para verificar su identidad, con los permisos openid, profile y w_member_social. Entiendo que todavía no se publicará contenido y que puedo retirar la autorización y solicitar la supresión de mis datos." Record notice version and time privately, without token values. Existing enrollment CLI confirmation happens after UserInfo; it is NOT sufficient on its own as pre-access consent.
4. Only then use LinkedIn Developer Portal token generator for the 3-legged grant with exact scopes. Run python3 scripts/linkedin-enroll.py from the verified release. Do not send any secret to ChatGPT. The code currently requires optional documented introspection fields; if absent, review a sanitized diagnostic, do not relax checks silently.
5. The operator must explicitly own and execute expiry/disconnect/deletion handling during the pilot. Verify the following removal procedure with synthetic files before real enrollment; check the actual backup exclusions and absence of additional copies. No unattended renewal or collection.

## Manual disconnect and deletion runbook (owner only)

Revoke the app under LinkedIn Settings & Privacy > Data privacy > Other applications > Permitted Services. Record only non-sensitive completion status. Then log in as the same unprivileged OVH operator. The current enrollment version never copies profile data into MongoDB or the MCP; it stores only a local sealed credential package. Do not run deletion unless the operator has confirmed the account is to be removed or an applicable expiry/deletion condition has occurred.

Check the exact path ~/.smm-linkedin-personal, owned by the operator, mode 0700, not a symlink, containing only regular files vault.key and account.enc.json (mode 0600). If anything differs, stop and inspect locally without printing contents. Remove exactly those two files and then the empty directory; do not use recursive deletion. Confirm path no longer exists. Check for any operator-created copies/backups and remove data in accordance with the applicable deletion requirements. File unlinking is not guaranteed physical erasure on every storage medium. Do not delete the LinkedIn account, app registration, ChatGPT connector, private Keycloak, or other project data. Revoking on LinkedIn alone does not remove local data, and deleting local files alone does not revoke the remote grant.

A production-grade revocation/deletion workflow, automatic expiry monitoring, and verified backup lifecycle remain required before enabling additional users or unattended operation. Do not claim these features already exist. No publication or permission expansion is authorized by this change.
