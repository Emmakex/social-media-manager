# Dedicated video authority and reservation accounting (candidate)

The isolated video authority reads only an operator-created routine-video.json in a canonical owner-only 0700 directory. File requirements: 0600, owner UID, regular file, single link, no symlink, canonical JSON, at most 4096 bytes. Example schema (epoch is a placeholder, not a usable grant):

```json
{"mode":"owner-confirmed-video-v1","epoch":"<fresh 64 lower-case hexadecimal characters>","host":"oaisdmntprnortheu.blob.core.windows.net","ingestionEnabled":false}
```

Only one of the two previously reviewed compiled hosts may be selected. No image-policy fallback, publication switch, new OAuth scope or browser write route exists. Grants are process-local object identities with maximum 120-second deadlines. Serialized policy observations bind the grant to the selected host, current policy revision and boot nonce. Observed removal, disable, change or restart invalidates earlier grants. Always rotate the operator epoch on replacement; a transient change between observations cannot be detected by polling. The future runtime must separately enforce exact owner OAuth, bind each grant to the specific attachment and claim, and check authority before and after each external stage. No publication authority is created.

Reservation accounting is process-local: one active transfer, at most two full 160 MiB reservations (320 MiB total), 30-minute candidate asset TTL. Expiry never releases a reservation automatically. Only the trusted future lifecycle manager can release after verified deletion. This does not impose a physical disk quota, delete assets, reconcile a restart or protect multiple processes. Before activation implement a dedicated filesystem quota or equivalent durable admission mechanism, exclusive process ownership, crash recovery and TTL cleanup, and test them. No production service or MCP registration imports this module.

Five synthetic tests exercise strict policy shape, filesystem restrictions, expiry, observed revocation, restart, forged grant rejection and reservation accounting. No real reference, network call, provider operation or publication is authorized.
