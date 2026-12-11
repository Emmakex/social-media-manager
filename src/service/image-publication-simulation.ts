// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// CI-only simulation. The only transport is a closed local mock.
// No live identity, real fetch, provider submission, public route or execution grant.
import { parseImagePlan,imagePlanHash,parseImageDescriptor,assertImageBytes } from '../core/linkedin-image-plan.ts';
import { uploadClaimedImageCandidate } from '../providers/linkedin-image-upload.ts';
import type { PrivateImageStore } from '../storage/private-image-store.ts';
import type { ImageReviewLedger } from '../storage/image-review-ledger.ts';
import type { ImageSimulationLedger,SimulationRecord,Stage } from '../storage/image-simulation-ledger.ts';

const workspace='smm-owner-workspace';
export const SIMULATION_ACCOUNT='linkedin-personal:'+'a'.repeat(64);
const uuid=(s:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
const digest=(s:string)=>/^[a-f0-9]{64}$/.test(s);
const registerUrl='https://api.linkedin.com/v2/assets?action=registerUpload';
const asset='urn:li:digitalmediaAsset:CI_SIMULATION';
const uploadUrl='https://api.linkedin.com/mediaUpload/CI_SIMULATION/feedshare-uploadedImage/0?sync=1&ut=synthetic';
const mechanism='com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest';
export type Scenario='success'|'register-rejected'|'register-unknown'|'upload-rejected'|'upload-unknown'|'submit-rejected'|'submit-unknown';
export type SimulationPermit=Readonly<{schema:'image-simulation-permit-v1';planId:string;hash:string;expiresAt:number}>;
type Dependencies=Readonly<{
  ledger:ImageSimulationLedger;
  assets:Pick<PrivateImageStore,'read'>;
  reviews:Pick<ImageReviewLedger,'receipt'>;
  readPlan:(workspaceId:string,draftId:string,planId:string)=>Promise<unknown>;
  resolveAccount:()=>Promise<string>;
  // Trusted separate fixture authorization, not the review receipt or caller JSON.
  resolvePermit:(planId:string)=>Promise<SimulationPermit|null>;
  now?:()=>number;
}>;
type Request=Readonly<{draftId:string;planId:string;hash:string}>;
type Operation='register'|'upload'|'submit';

export function createImagePublicationSimulator(d:Dependencies){
  if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.SMM_IMAGE_SIMULATION_LAB!=='1')
    throw Error('disposable CI simulation only');
  const now=d.now??Date.now;
  const clock=()=>{const n=now();if(!Number.isSafeInteger(n)||n<=0)throw Error('invalid clock');return n;};
  async function snapshot(q:Request){
    if(!uuid(q.draftId)||!uuid(q.planId)||!digest(q.hash))throw Error('invalid simulation identifiers');
    const p=parseImagePlan(await d.readPlan(workspace,q.draftId,q.planId));
    if(p.draftId!==q.draftId||p.planId!==q.planId||p.accountId!==SIMULATION_ACCOUNT||
      p.accountId!==await d.resolveAccount()||imagePlanHash(p)!==q.hash||p.expiresAt<=clock())
      throw Error('simulation plan unavailable');
    const r=await d.reviews.receipt(workspace,q.draftId,q.planId);
    if(r.draftId!==q.draftId||r.planId!==q.planId||r.state!=='reviewed'||r.executionEligible!==false||
      r.hash!==q.hash||r.imageSha256!==p.image.sha256||r.expiresAt!==p.expiresAt||
      !Number.isSafeInteger(r.approvedAt)||r.approvedAt>clock())throw Error('review evidence mismatch');
    const permit=await d.resolvePermit(p.planId);
    if(!permit||permit.schema!=='image-simulation-permit-v1'||permit.planId!==p.planId||permit.hash!==q.hash||
      !Number.isSafeInteger(permit.expiresAt)||permit.expiresAt>p.expiresAt||permit.expiresAt<=clock())
      throw Error('separate simulation permit required');
    const stored=await d.assets.read(workspace,p.image.assetId);
    if(stored.meta.schema!=='private-image-v1'||stored.meta.workspaceId!==workspace||
      stored.meta.expiresAt<p.expiresAt||JSON.stringify(parseImageDescriptor(stored.meta.image))!==JSON.stringify(p.image))
      throw Error('simulation asset binding mismatch');
    const bytes=Buffer.from(stored.bytes);
    assertImageBytes(p.image,bytes);
    if(Math.min(p.expiresAt,permit.expiresAt)<=clock())throw Error('expired simulation');
    return {p,bytes};
  }

  return Object.freeze({
    async run(q:Request,scenario:Scenario='success'){
      if(!['success','register-rejected','register-unknown','upload-rejected','upload-unknown','submit-rejected','submit-unknown'].includes(scenario))
        throw Error('invalid mock scenario');
      // Bind the request before any awaits; never reread mutable caller values.
      const request=Object.freeze({draftId:q.draftId,planId:q.planId,hash:q.hash});
      const initial=await snapshot(request);
      // One durable insert per plan. A failed/ambiguous claim MUST NOT enter transport.
      let record:SimulationRecord=await d.ledger.claim(initial.p,clock());
      const operations:Operation[]=[];
      const advance=async(next:Stage)=>{record=await d.ledger.advance(record,next,clock());};
      const result=(stage:'simulated'|'failed'|'unknown')=>Object.freeze({
        draftId:request.draftId,planId:request.planId,state:stage,simulationOnly:true as const,
        publicationEnabled:false as const,executionEligible:false as const,
        reconciliationRequired:stage==='unknown',mockOperations:Object.freeze([...operations])});
      const finish=async(stage:'simulated'|'failed'|'unknown')=>{
        try{await advance(stage);return result(stage);}
        catch{return result('unknown');}
      };
      try{
        const {p,bytes}=await snapshot(request);
        await advance('registering');
        // Closed mock: even URLs that look like provider URLs are compared locally.
        // No real fetch is captured or delegated, and no live credentials are accepted.
        const mock:typeof fetch=async(url,init)=>{
          const u=String(url);
          if(init?.redirect!=='error'||new Headers(init?.headers).get('authorization')!=='Bearer synthetic-token')
            throw Error('unexpected mock transport');
          if(u===registerUrl&&init.method==='POST'&&operations.length===0&&record.stage==='registering'){
            await snapshot(request);
            operations.push('register');
            const body=JSON.parse(String(init.body)).registerUploadRequest;
            if(body.owner!=='urn:li:person:CI_SIMULATION'||body.supportedUploadMechanism?.[0]!=='SYNCHRONOUS_UPLOAD')
              throw Error('invalid simulated registration');
            if(scenario==='register-unknown')throw Error('synthetic timeout');
            if(scenario==='register-rejected')return new Response(null,{status:403});
            return new Response(JSON.stringify({value:{asset,uploadMechanism:{[mechanism]:{uploadUrl,headers:{}}}}}),
              {status:200,headers:{'content-type':'application/json'}});
          }
          if(u===uploadUrl&&init.method==='PUT'&&operations.length===1&&operations[0]==='register'&&record.stage==='registering'){
            const fresh=await snapshot(request);
            if(!(init.body instanceof Uint8Array)||!Buffer.from(init.body).equals(fresh.bytes)||
              new Headers(init.headers).get('content-type')!==p.image.mime)throw Error('simulated upload binding mismatch');
            await advance('uploading');
            operations.push('upload');
            if(scenario==='upload-unknown')throw Error('synthetic timeout');
            if(scenario==='upload-rejected')return new Response(null,{status:403});
            return new Response(null,{status:201});
          }
          throw Error('unexpected mock operation');
        };
        const uploaded=await uploadClaimedImageCandidate({plan:p,approvedHash:request.hash,bytes,
          identity:{accountId:SIMULATION_ACCOUNT,subject:'CI_SIMULATION',accessToken:'synthetic-token',
            expiresAt:Math.floor(clock()/1000)+3600}},mock,clock);
        if(uploaded.state!=='uploaded')return finish(uploaded.state);
        if(uploaded.asset!==asset||operations.join(',')!=='register,upload'||record.stage!=='uploading')
          return finish('unknown');
        await advance('uploaded');
        // Re-read and rebind the plan, permit, account, evidence and bytes before
        // the final simulated creation. No real API payload or post endpoint yet.
        await snapshot(request);
        await advance('submitting');
        operations.push('submit');
        if(scenario==='submit-unknown')return finish('unknown');
        if(scenario==='submit-rejected')return finish('failed');
        return finish('simulated');
      }catch{
        // Fail closed after claim; any ambiguous transition is non-replayable.
        return finish('unknown');
      }
    }
  });
}
