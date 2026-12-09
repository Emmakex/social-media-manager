// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Local preflight/status only. No transport, live confirmation or execution.
import { lstat,realpath,mkdir } from 'node:fs/promises';
import { join,isAbsolute,resolve } from 'node:path';
import { prepareLinkedInAssetPilotCandidate } from '../providers/linkedin-image-asset-pilot.ts';
import { inspectAssetPilotJournal,assetPilotDirectory,type AssetPilotSlot } from '../storage/image-asset-pilot-journal.ts';
async function statIfPresent(path:string){
  try{return await lstat(path);}
  catch(e){if((e as NodeJS.ErrnoException).code==='ENOENT')return null;throw e;}
}
async function ownerRoot(root:string,slot:AssetPilotSlot='original'){
  if(typeof process.getuid!=='function'||!isAbsolute(root)||resolve(root)!==root||await realpath(root)!==root)
    throw Error('unsafe owner root');
  const st=await lstat(root);
  if(!st.isDirectory()||st.uid!==process.getuid()||(st.mode&0o022)!==0)
    throw Error('unsafe owner root');
  const parent=join(root,'.smm-linkedin-image-pilot');
  return {parent,dir:join(parent,assetPilotDirectory(slot))};
}
async function validParent(parent:string){
  const s=await statIfPresent(parent);
  if(!s)return false;
  if(!s.isDirectory()||s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o700||await realpath(parent)!==parent)
    throw Error('unsafe pilot parent');
  return true;
}
export async function inspectOwnerAssetPilot(root:string,slot:AssetPilotSlot='original'){
  const {parent,dir}=await ownerRoot(root,slot);
  if(!await validParent(parent)||!await statIfPresent(dir))
    return Object.freeze({state:'not-started',claimPresent:false,publicationEnabled:false,liveExecutionEnabled:false});
  // No repair or deletion on corrupt, incomplete or suspicious journal.
  const r=await inspectAssetPilotJournal(dir);
  return Object.freeze({state:r.state,stage:r.stage,hash:r.hash,claimPresent:true,
    imageIdRecorded:r.image!==null,readinessVerified:false,reconciliationRequired:r.reconciliationRequired,
    retryAllowed:false,publicationEnabled:false,liveExecutionEnabled:false,...(r.diagnostic?{diagnostic:r.diagnostic}:{})});
}
export async function prepareOwnerAssetPilot(root:string,now=Date.now,slot:AssetPilotSlot='original'){
  const {parent,dir}=await ownerRoot(root,slot);
  if(!await validParent(parent)){
    try{await mkdir(parent,{mode:0o700});}
    catch(e){if((e as NodeJS.ErrnoException).code!=='EEXIST')throw e;}
    if(!await validParent(parent))throw Error('missing pilot parent');
  }
  if(await statIfPresent(dir))throw Error('existing claim must be preserved');
  const expiresAt=now()+600000;
  const b=await prepareLinkedInAssetPilotCandidate(root,expiresAt,now,slot);
  if(await statIfPresent(dir))throw Error('existing claim must be preserved');
  // Do not export the bound account identifier, vault location, token or subject.
  return Object.freeze({schema:'asset-pilot-preflight-v1',hash:b.hash,imageSha256:b.imageSha256,
    version:b.version,imageWidth:256,imageHeight:256,expiresAt:b.expiresAt,
    identityEvidence:'local-enrollment-only',claimPresent:false,preflightOnly:true,
    readinessVerified:false,publicationEnabled:false,liveExecutionEnabled:false});
}
