// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import { createVideoReceiveService } from '../service/video-receive-service.ts';
import type { OwnerSessionPort } from './owner-session.ts';
import { readInstalledVideoReceiveTrustCandidate,readInstalledVideoReceiveSigningKeyCandidate } from './video-receive-delegation.ts';
import { readVideoPolicyCandidate } from './routine-video-policy.ts';
import { requestInstalledVideoStatusCandidate } from './video-status-transport.ts';
import { identifyInstalledVideoCandidate,forwardInstalledDelegatedVideoCandidate } from '../providers/chatgpt-video-download.ts';
export function createInstalledVideoReceiveService(root:string,sessions:OwnerSessionPort){
  return createVideoReceiveService({sessions,readTrust:readInstalledVideoReceiveTrustCandidate,
    readKey:()=>readInstalledVideoReceiveSigningKeyCandidate(root),policy:()=>readVideoPolicyCandidate(root),
    status:requestInstalledVideoStatusCandidate,identify:identifyInstalledVideoCandidate,forward:forwardInstalledDelegatedVideoCandidate});
}
