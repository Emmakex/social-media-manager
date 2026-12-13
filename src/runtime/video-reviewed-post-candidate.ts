// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Pure preparation only. A matching hash is not an owner authorization.
// The future controller must supply independently authenticated account identity,
// durable owner approval and a receipt read by the trusted upload reader.
// No provider request, journal claim, MCP registration or execution authority.
import { assertApprovedVideoPlan } from '../core/linkedin-video-plan.ts';
import { buildVideoPostPayload } from '../providers/linkedin-video-upload-https.ts';
import { VIDEO_VERSION } from '../providers/linkedin-rest-video-contract.ts';

type Identity=Readonly<{accountId:string;owner:string}>;
type Receipt=Readonly<{owner:string;video:string;sha256:string;byteLength:number;parts:number}>;

export function prepareReviewedVideoPostCandidate(plan:unknown,reviewHash:string,identity:Identity,receipt:Receipt,now:number){
  const p=assertApprovedVideoPlan(plan,reviewHash,receipt,now);
  if(p.accountId!==identity.accountId||identity.owner!==receipt.owner||
    !Number.isSafeInteger(receipt.parts)||receipt.parts<1||receipt.parts>64||
    receipt.parts>receipt.byteLength||receipt.parts*4*1024*1024<receipt.byteLength)
    throw Error('video post binding rejected');
  const body=buildVideoPostPayload(identity.owner,receipt.video,p.text,p.title);
  return Object.freeze({reviewHash,accountId:p.accountId,planId:p.planId,draftId:p.draftId,
    expiresAt:p.expiresAt,sha256:p.video.sha256,byteLength:p.video.byteLength,
    video:receipt.video,providerVersion:VIDEO_VERSION,body,publicationEnabled:false as const});
}
