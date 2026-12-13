// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Read-only probe of the exact staged writer namespace; no socket or approval.
import { inspectLockedVideoStorageCandidate } from './video-installed-storage.ts';
import { inspectVideoIntakeCandidate } from './video-private-intake.ts';
import { lstat } from 'node:fs/promises';
const root='/var/lib/smm-video-broker';
await inspectLockedVideoStorageCandidate();
if((await inspectVideoIntakeCandidate(root)).state!=='empty')throw Error('input not empty');
const s=await lstat(root+'/video-intake-admissions.sqlite');
if(!s.isFile()||s.uid!==process.getuid?.()||s.nlink!==1||(s.mode&0o7777)!==0o600)throw Error('ledger unavailable');
console.log('VIDEO_INTAKE_WRITER_NAMESPACE_OK');
