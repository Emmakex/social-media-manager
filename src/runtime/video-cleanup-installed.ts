// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import { createVideoCleanupService } from '../service/video-cleanup-service.ts';
import type { OwnerSessionPort } from './owner-session.ts';
import type { VideoOperationGate } from '../service/video-operation-gate.ts';
import { readInstalledVideoCleanupTrustCandidate,readInstalledVideoCleanupSigningKeyCandidate } from './video-receive-delegation.ts';
import { requestInstalledVideoCleanup } from './video-cleanup-transport.ts';
export function createInstalledVideoCleanup(root:string,sessions:OwnerSessionPort,operationGate:VideoOperationGate){
  return createVideoCleanupService({sessions,operationGate,readTrust:readInstalledVideoCleanupTrustCandidate,
    readKey:()=>readInstalledVideoCleanupSigningKeyCandidate(root),request:requestInstalledVideoCleanup});
}
