// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Private composition boundary; deliberately no listening HTTP server or
// production route. Caller must enforce trusted TLS and exact host, separate
// owner sessions, bounded requests and per-request immutable Authorization.
import { createImageExecutionOAuthPolicy } from '../auth/image-execution-oauth.ts';
import { createImageExecutionComposition } from '../service/image-execution-composition.ts';
import { OwnerImageExecutionWeb } from './owner-image-execution-web.ts';
import { readImageExecutionEpoch } from './image-execution-gate.ts';
import type { OwnerSessions } from './owner-session.ts';
type Deps=Omit<Parameters<typeof createImageExecutionComposition>[0],'sessions'|'readActiveEpoch'> & {
  executionSessions:OwnerSessions;gateDirectory:string;
  oauthConfig:Parameters<typeof createImageExecutionOAuthPolicy>[0];
  oauthDependencies:Parameters<typeof createImageExecutionOAuthPolicy>[1];
};
export function createImageExecutionBoundary(d:Deps){
  const policy=createImageExecutionOAuthPolicy(d.oauthConfig,d.oauthDependencies);
  const c=createImageExecutionComposition({...d,sessions:d.executionSessions,readActiveEpoch:()=>readImageExecutionEpoch(d.gateDirectory,d.now)});
  const ownerWeb=new OwnerImageExecutionWeb(d.executionSessions,{review:c.ownerReview,authorize:c.ownerAuthorize});
  return Object.freeze({
    metadata:policy.metadata,metadataUrl:policy.metadataUrl,
    authorize:policy.authorize,
    ownerWeb:(request:Parameters<OwnerImageExecutionWeb['handle']>[0])=>ownerWeb.handle(request),
    // Transport/session construction follows initial HTTP authentication.
    // Tool calls and execution checkpoints re-introspect this exact bearer.
    async createServer(header:string|undefined){
      const initial=await policy.authorize(header);
      if(!initial.ok)throw Error('unauthorized image execution');
      return c.createServer(async()=>{
        const a=await policy.authorize(header);
        if(!a.ok)throw Error('image execution authorization denied');
        return {context:a.context,scopes:a.scopes};
      });
    }
  });
}
