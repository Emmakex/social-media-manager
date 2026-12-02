# Phase 2B — publication storage contract

Copyright (c) 2026 Eduardo Yauri.

The adapter uses a MongoDB-compatible collection port and conditional single-document writes. One document holds a draft and its bounded plan history, allowing revision checks and plan state transitions in the same update. A claim is exclusive per plan; distinct plans can still contain the same content. No automatic retry of a submitting or unknown plan is permitted. A crash after submission requires reconciliation, not resubmission.

The storage boundary is internal: it does not authenticate actors, validate account ownership, provide an MCP endpoint, or connect a live provider. All inputs must be validated and authorized by the future service. Use server-controlled time, acknowledged durable writes, a primary read policy and a private database. Set schema validation and indexes after testing against MongoDB. The 100-plan ceiling is a temporary bound; retention and archival must be designed before production.

## Local evidence — 2026-12-02

Node 22.16.0: syntax check and five simulator tests passed, zero failures.
Source blob SHA: b44a0ba95eb762b446e6436904fca11cad97b044.
Test blob SHA: 6e675c816a3f541fcf39ed925ba6e6e3532e80a5.

Commands:
- node --experimental-strip-types --check src/storage/mongo-publication.ts
- node --experimental-strip-types --test test/mongo-publication.test.ts

This is not MongoDB integration evidence. The test simulates collection methods and recreates the adapter, not a database or server process. The package registry was unreachable (DNS), and neither mongod nor Docker was available. No MongoDB driver was installed, no real database was contacted, and existing CI had no recorded run when checked.

## Acceptance gates before use

1. Pin and lock the official driver; add a typed collection wrapper and schema validation.
2. Run the same concurrency/revision checks against an isolated real MongoDB instance, including independent clients, reconnect, durable writes and crash recovery.
3. Integrate with authenticated workspace/account/owner approval, protected worker and receipt reconciliation.
4. Run full static type checks, all tests and remote CI. No LinkedIn credentials, real posts or production deployment until the gates pass.
