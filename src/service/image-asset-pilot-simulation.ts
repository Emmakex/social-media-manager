// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Closed offline asset-only fixture. No fetch injection, vault, real identity,
// provider GET, post builder, credentials, public route or execution grant.
import { createHash } from 'node:crypto';
import { parseImagePlan,imagePlanHash } from '../core/linkedin-image-plan.ts';
import { REST_IMAGE_CONTRACT_VERSION,prepareRestImageInitializeCandidate,
  prepareRestImageUploadCandidate,classifyRestImageUploadObservation } from '../providers/linkedin-rest-image-contract.ts';
import { createAssetPilotBinding,claimAssetPilot,inspectAssetPilotJournal } from '../storage/image-asset-pilot-journal.ts';

const identity=Object.freeze({clientId:'asset-only-ci-fixture',subject:'CI_ASSET_ONLY'});
const accountId='linkedin-personal:'+createHash('sha256').update(JSON.stringify([identity.clientId,identity.subject])).digest('hex');
const image='urn:li:image:CI_ASSET_ONLY_1';
const uploadUrl='https://www.linkedin.com/dms-uploads/CI_ASSET_ONLY_1/uploaded-image/0?sync=0&ut=synthetic-fixture';
const bytes=()=>Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQLIwEAAG6APQlexPzAAAAAElFTkSuQmCC','base64');
const imageSha256=createHash('sha256').update(bytes()).digest('hex');
const scenarios=['success','initialize-rejected','initialize-unknown','initialize-malformed',
  'invalid-destination','expired-destination','upload-rejected','upload-unknown','upload-unexpected-status'] as const;
export type AssetPilotScenario=typeof scenarios[number];
type State='uploaded-unverified'|'failed'|'unknown';
type Operation='initialize'|'upload';
const rejectStatuses=[400,401,403,404,413,415,422];
function checkTime(expiresAt:number,now:number){
  if(!Number.isSafeInteger(now)||now<=0||!Number.isSafeInteger(expiresAt)||expiresAt<=now||expiresAt-now>900000)
    throw Error('invalid fixture expiry');
}
export function prepareAssetOnlySimulation(expiresAt:number,now=Date.now()){
  checkTime(expiresAt,now);
  return createAssetPilotBinding(accountId,imageSha256,expiresAt);
}

export async function simulateAssetOnlyPilot(input:{
  dir:string;expiresAt:number;confirmedHash:string;scenario?:AssetPilotScenario;now?:()=>number
}){
  const dir=input.dir,expiresAt=input.expiresAt,confirmedHash=input.confirmedHash;
  const scenario=input.scenario??'success',now=input.now??Date.now;
  if(!scenarios.includes(scenario))throw Error('invalid mock scenario');
  const binding=prepareAssetOnlySimulation(expiresAt,now());
  // Fixture-only plan satisfies the existing pure image request builders.
  // Never sent to a post endpoint; no caller-provided identity, text or bytes.
  const plan=parseImagePlan({schema:'linkedin-single-image-v1',workspaceId:'smm-owner-workspace',
    draftId:'12345678-1234-4234-8234-123456789abc',planId:'22345678-1234-4234-8234-123456789abc',
    accountId,revision:1,text:'Synthetic asset-only fixture; never publish',visibility:'PUBLIC',expiresAt,
    image:{assetId:'32345678-1234-4234-8234-123456789abc',sha256:imageSha256,byteLength:bytes().length,
      mime:'image/png',width:1,height:1,altText:'Synthetic test pixel'}});
  const approvedHash=imagePlanHash(plan);
  const base={plan,approvedHash,bytes:bytes(),identity};
  const init=prepareRestImageInitializeCandidate(base,now());
  // All subsequent operations require the exclusively persisted one-shot claim.
  const journal=await claimAssetPilot(dir,binding,confirmedHash,now());
  const operations:Operation[]=[];
  let knownImage:string|null=null;
  function fresh(){checkTime(expiresAt,now());}

  // These are closed local fixture functions, NOT an adapter accepting fetch.
  // Validate exact wire candidates and durable stage before synthesizing responses.
  async function mockInitialize(req:ReturnType<typeof prepareRestImageInitializeCandidate>){
    fresh();
    const r=await inspectAssetPilotJournal(dir);
    if(r.stage!=='initializing'||r.hash!==binding.hash||operations.length!==0||
      req.url!=='https://api.linkedin.com/rest/images?action=initializeUpload'||req.method!=='POST'||
      req.headers['linkedin-version']!==REST_IMAGE_CONTRACT_VERSION||
      req.headers['x-restli-protocol-version']!=='2.0.0'||Object.hasOwn(req.headers,'authorization')||
      req.body!==JSON.stringify({initializeUploadRequest:{owner:'urn:li:person:'+identity.subject}}))
      throw Error('unexpected initialization fixture');
    operations.push('initialize');
    if(scenario==='initialize-unknown')throw Error('synthetic acknowledgement loss');
    if(scenario==='initialize-rejected')return {status:403,redirected:false,body:null};
    if(scenario==='initialize-malformed')return {status:200,redirected:false,body:{value:{image:'invalid'}}};
    return {status:200,redirected:false,body:{value:{image,
      uploadUrl:scenario==='invalid-destination'?'https://evil.example/invalid':uploadUrl,
      uploadUrlExpiresAt:scenario==='expired-destination'?now():Math.min(expiresAt,now()+60000)}}};
  }
  async function mockUpload(req:ReturnType<typeof prepareRestImageUploadCandidate>){
    fresh();
    const r=await inspectAssetPilotJournal(dir);
    if(r.stage!=='uploading'||r.image!==image||r.hash!==binding.hash||operations.join(',')!=='initialize'||
      req.url!==uploadUrl||req.method!=='PUT'||req.image!==image||
      req.headers['content-type']!=='image/png'||Object.hasOwn(req.headers,'authorization')||
      req.uploadUrlExpiresAt<=now()||!Buffer.from(req.body).equals(bytes()))
      throw Error('unexpected upload fixture');
    operations.push('upload');
    if(scenario==='upload-unknown')throw Error('synthetic acknowledgement loss');
    return {status:scenario==='upload-rejected'?403:scenario==='upload-unexpected-status'?202:201,redirected:false};
  }
  async function execute():Promise<State>{
    await journal.initializing(now());
    const observation=await mockInitialize(init);
    if(observation.redirected||observation.status!==200)
      return !observation.redirected&&rejectStatuses.includes(observation.status)?'failed':'unknown';
    const candidate=observation.body?.value?.image;
    // Preserve a syntactically valid returned image ID BEFORE checking the
    // transient upload capability. A bad destination can still leave an orphan.
    if(typeof candidate!=='string'||!/^urn:li:image:[A-Za-z0-9_-]{1,128}$/.test(candidate))return 'unknown';
    knownImage=candidate;
    const observedAt=now();
    await journal.registered(candidate,observedAt);
    const put=prepareRestImageUploadCandidate({...base,initialization:{planId:plan.planId,hash:approvedHash,
      accountId,imageSha256,version:REST_IMAGE_CONTRACT_VERSION,observedAt,body:observation.body}},now());
    await journal.uploading(now());
    const response=await mockUpload(put);
    return classifyRestImageUploadObservation(response.status,response.redirected).state as State;
  }
  let state:State;
  try{state=await execute();}catch{state='unknown';}
  try{
    const receipt=await journal.finish(state,now());
    return Object.freeze({...receipt,simulationOnly:true as const,journalConfirmed:true as const,
      mockOperations:Object.freeze([...operations])});
  }catch{
    // Do not try another journal transition. Keep the claim and report uncertain
    // persistence. An in-memory image ID is not a durable reconciliation receipt.
    return Object.freeze({hash:binding.hash,stage:'unknown' as const,image:knownImage,state:'unknown' as const,
      readinessVerified:false,publicationEnabled:false,reconciliationRequired:true,retryAllowed:false,
      simulationOnly:true as const,journalConfirmed:false as const,mockOperations:Object.freeze([...operations])});
  }
}
