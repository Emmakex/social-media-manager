// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline reusable REST request sequence, not a live execution permit.
// Only a future reviewed runtime may bind authenticated observations and durable claims.
import { parseImagePlan,assertApprovedImagePlan,type ImagePlan } from '../core/linkedin-image-plan.ts';
import { REST_IMAGE_CONTRACT_VERSION,prepareRestImageInitializeCandidate,prepareProviderIssuedImageUploadCandidate,
  parseProviderIssuedImageCapability,classifyRestImageUploadObservation,classifyRestImageAvailability,
  prepareRestImagePostCandidate,classifyRestImagePostObservation } from './linkedin-rest-image-contract.ts';

import { MAX_IMAGE_READINESS_CHECKS,IMAGE_READINESS_INTERVAL_MS } from '../core/image-readiness-policy.ts';

type Identity=Readonly<{subject:string;clientId:string}>;
type Input=Readonly<{plan:ImagePlan;approvedHash:string;bytes:Uint8Array;identity:Identity}>;
type State='new'|'registering'|'registered'|'uploading'|'uploaded'|'checking'|'available'|'submitting'|'accepted'|'stopped';
type Observation=Readonly<{status:number;redirected:boolean;body:unknown;restliId?:string|null}>;
const validStatus=(r:Observation)=>Number.isInteger(r.status)&&r.status>=200&&r.status<=599&&typeof r.redirected==='boolean';
export function createApprovedImageSequence(raw:Input,now=Date.now){
  const plan=parseImagePlan(raw.plan),approvedHash=raw.approvedHash,bytes=Buffer.from(raw.bytes),identity=Object.freeze({...raw.identity});
  const input={plan,approvedHash,bytes,identity};
  const check=()=>assertApprovedImagePlan(plan,approvedHash,bytes,now());
  check();
  // Validates account/subject binding before any operation can be constructed.
  prepareRestImageInitializeCandidate(input,now());
  let state:State='new',checks=0,lastPendingAt:number|null=null;
  let registration:Parameters<typeof prepareProviderIssuedImageUploadCandidate>[0]['initialization']|undefined;
  let image:string|undefined,uploadedAt:number|undefined;
  let readiness:Parameters<typeof prepareRestImagePostCandidate>[0]['readiness']|undefined;
  const requireState=(expected:State)=>{if(state!==expected)throw Error('image sequence state denied');check();};
  function transition<T>(fn:()=>T):T{
    try{return fn();}catch{state='stopped';throw Error('approved image sequence stopped');}
  }
  return Object.freeze({
    state:()=>state,
    // These functions construct requests only. Durable stage persistence and
    // separate owner execution authority must precede any future live send.
    initialize:()=>transition(()=>{
      requireState('new');const request=prepareRestImageInitializeCandidate(input,now());state='registering';return request;
    }),
    observeRegistration:(r:Observation)=>transition(()=>{
      requireState('registering');
      if(!validStatus(r)||r.status!==200||r.redirected)throw Error('registration rejected');
      const observedAt=now(),cap=parseProviderIssuedImageCapability(r.body,observedAt);
      // Snapshot only the exact authenticated capability values, never retain
      // arbitrary provider properties or caller-mutable response objects.
      registration=Object.freeze({planId:plan.planId,hash:approvedHash,accountId:plan.accountId,imageSha256:plan.image.sha256,
        version:REST_IMAGE_CONTRACT_VERSION,observedAt,body:Object.freeze({value:cap})});
      image=cap.image;state='registered';
      return Object.freeze({image,uploadUrlExpiresAt:cap.uploadUrlExpiresAt});
    }),
    upload:()=>transition(()=>{
      requireState('registered');if(!registration)throw Error('registration missing');
      const request=prepareProviderIssuedImageUploadCandidate({...input,initialization:registration},now());
      state='uploading';return request;
    }),
    observeUpload:(r:Observation)=>transition(()=>{
      requireState('uploading');
      if(!validStatus(r)||classifyRestImageUploadObservation(r.status,r.redirected).state!=='uploaded-unverified')throw Error('upload unconfirmed');
      uploadedAt=now();registration=undefined;state='uploaded';
      return Object.freeze({state:'uploaded-unverified' as const,publicationEnabled:false as const});
    }),
    checkAvailability:()=>transition(()=>{
      requireState('uploaded');if(!image||checks>=MAX_IMAGE_READINESS_CHECKS||
        (lastPendingAt!==null&&now()-lastPendingAt<IMAGE_READINESS_INTERVAL_MS))throw Error('readiness check denied');
      checks++;state='checking';
      return Object.freeze({url:'https://api.linkedin.com/rest/images/'+encodeURIComponent(image),method:'GET' as const,
        headers:Object.freeze({'linkedin-version':REST_IMAGE_CONTRACT_VERSION,'x-restli-protocol-version':'2.0.0','accept':'application/json'}),
        contractOnly:true as const,publicationEnabled:false as const});
    }),
    observeAvailability:(r:Observation)=>transition(()=>{
      requireState('checking');if(!image||!validStatus(r))throw Error('invalid readiness');
      const owner='urn:li:person:'+identity.subject;
      const result=classifyRestImageAvailability({image,owner,status:r.status,redirected:r.redirected,body:r.body});
      if(result==='pending'){
        lastPendingAt=now();state=checks<MAX_IMAGE_READINESS_CHECKS?'uploaded':'stopped';
        return Object.freeze({state:'pending' as const,publicationEnabled:false as const});
      }
      if(result!=='available')throw Error('availability denied');
      readiness=Object.freeze({status:200,redirected:false,observedAt:now(),body:Object.freeze({id:image,owner,status:'AVAILABLE'})});
      state='available';
      return Object.freeze({state:'available' as const,publicationEnabled:false as const});
    }),
    post:()=>transition(()=>{
      requireState('available');if(!image||uploadedAt===undefined||!readiness)throw Error('readiness missing');
      const request=prepareRestImagePostCandidate({...input,binding:{schema:'rest-image-upload-contract-v1',version:REST_IMAGE_CONTRACT_VERSION,
        planId:plan.planId,hash:approvedHash,accountId:plan.accountId,imageSha256:plan.image.sha256,image,uploadedAt},readiness},now());
      state='submitting';return request;
    }),
    observePost:(r:Observation)=>transition(()=>{
      // Final acceptance can arrive after approval expiry; do not erase a
      // known outcome merely because the request was slow.
      if(state!=='submitting'||!validStatus(r))throw Error('post observation denied');
      const result=classifyRestImagePostObservation(r.status,r.redirected,r.restliId??null);
      state=result.state==='accepted'?'accepted':'stopped';
      return Object.freeze({...result,retryAllowed:false as const,publicationEnabled:false as const});
    })
  });
}
