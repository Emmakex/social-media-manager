// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline composition; one instance per gateway process, no MCP registration.
import { createMediaIngestion, type MediaDependencies } from './media-ingestion.ts';
import { parseNormalizerOutput } from './offline-image-ingestion.ts';
import { PrivateImageStore } from '../storage/private-image-store.ts';
import { QuotaImageStore, DEFAULT_MEDIA_QUOTA } from '../storage/quota-image-store.ts';
type Options=Pick<MediaDependencies,'retrieve'|'normalize'|'readPolicy'|'now'>&{root:string;quota?:{bytes:number;files:number;pendingGraceMs:number}};
export async function createMediaPipeline(o:Options){
  const now=o.now??Date.now;
  const base=await PrivateImageStore.connect(o.root,now);
  const store=new QuotaImageStore(o.root,base,o.quota??DEFAULT_MEDIA_QUOTA,now);
  let busy=false;
  // Authorization closure belongs to this request only; never share identity state.
  const ingest=async(input:unknown,authorize:MediaDependencies['authorize'])=>{
    if(busy)throw Error('Image ingestion unavailable or rejected. Do not retry automatically.');
    busy=true;
    try{
      return await createMediaIngestion({authorize,readPolicy:o.readPolicy,retrieve:o.retrieve,normalize:o.normalize,parseNormalized:parseNormalizerOutput,persist:(w,i,t)=>store.putNormalized(w,i,t),now})(input);
    }finally{busy=false;}
  };
  // Internal maintenance only; not exposed as MCP tools. Shares store lock.
  return Object.freeze({ingest,sweep:()=>store.sweep('smm-owner-workspace'),readForReview:(id:string)=>store.read('smm-owner-workspace',id)});
}
