// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Internal text-only transport candidate. NOT registered in the public runtime or exposed as a tool.
// Caller must first obtain independent owner approval and a durable exclusive claim.
import type { Outcome } from '../service/publication-service.ts';
import { reverifyOwnerEnrollment } from './linkedin-enrollment-reader.ts';
const endpoint='https://api.linkedin.com/v2/ugcPosts';
export type ClaimedText=Readonly<{workspaceId:string;accountId:string;text:string;visibility:'PUBLIC';expiresAt:number}>;
export function createLinkedInTextAdapter(dir:string,send:typeof fetch=fetch,now=Date.now){
  return {
    async submit(snapshot:ClaimedText):Promise<Outcome>{
      if(snapshot.workspaceId!=='smm-owner-workspace'||snapshot.visibility!=='PUBLIC'||typeof snapshot.text!=='string'||
        !snapshot.text.trim()||Array.from(snapshot.text).length>3000||!Number.isSafeInteger(snapshot.expiresAt)||snapshot.expiresAt<=now())
        return {state:'failed'};
      const text=snapshot.text;
      let e:Awaited<ReturnType<typeof reverifyOwnerEnrollment>>;
      try{e=await reverifyOwnerEnrollment(dir,send,now);}catch{return {state:'failed'};}
      if(e.accountId!==snapshot.accountId||snapshot.expiresAt<=now()||e.expiresAt<=Math.floor(now()/1000)+60)return {state:'failed'};
      // Self-service Share on LinkedIn documented text endpoint; no fallback to another API.
      const payload={author:'urn:li:person:'+e.subject,lifecycleState:'PUBLISHED',
        specificContent:{'com.linkedin.ugc.ShareContent':{shareCommentary:{text},shareMediaCategory:'NONE'}},
        visibility:{'com.linkedin.ugc.MemberNetworkVisibility':'PUBLIC'}};
      try{
        const r=await send(endpoint,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000),
          headers:{authorization:'Bearer '+e.credentials.accessToken,'content-type':'application/json','x-restli-protocol-version':'2.0.0'},
          body:JSON.stringify(payload)});
        const id=r.headers.get('x-restli-id');
        await r.body?.cancel().catch(()=>{});
        if(r.redirected)return {state:'unknown'};
        if(r.status===201&&id&&/^urn:li:(?:share|ugcPost):[0-9]{1,30}$/.test(id))return {state:'accepted',providerId:id};
        if([400,401,403,404,422].includes(r.status))return {state:'failed'};
        // Any ambiguous outcome (including missing receipt, duplicates, timeout and server errors) is terminal.
        return {state:'unknown'};
      }catch{return {state:'unknown'};}
    }
  };
}
