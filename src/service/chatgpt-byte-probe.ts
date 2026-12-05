// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Temporary digest-only diagnostic. No asset persistence or publication.
import { createHash } from 'node:crypto';
import { retrieveChatGPTImage,reviewedDownloadTarget } from '../providers/chatgpt-image-download.ts';
import { MAX_IMAGE_BYTES } from '../core/linkedin-image-plan.ts';
export function parseByteProbeConfig(v:unknown,now=Date.now()){
  if(!v||typeof v!=='object'||Array.isArray(v))throw Error('invalid byte probe config');
  const o=v as Record<string,unknown>;
  if(Object.keys(o).length!==3||o.mode!=='digest-only'||typeof o.host!=='string'||
    typeof o.expiresAt!=='number'||!Number.isSafeInteger(o.expiresAt)||o.expiresAt<=now||o.expiresAt>now+1800000)throw Error('invalid byte probe config');
  reviewedDownloadTarget('https://'+o.host+'/',[o.host]);
  return Object.freeze({host:o.host,expiresAt:o.expiresAt});
}
type Retriever=typeof retrieveChatGPTImage;
export type ByteProbe=(url:string,mime?:string)=>Promise<{bytesRetrieved:true;byteLength:number;sha256:string;mime:'image/png'|'image/jpeg';provenanceVerified:false;publicationEnabled:false}>;
export function createByteProbe(readConfig:()=>Promise<unknown>,retrieve:Retriever=retrieveChatGPTImage,now=Date.now):ByteProbe{
  // Shared per gateway, not per MCP request. At most one active download.
  let busy=false;
  return async(url,mime)=>{
    if(busy)throw Error('byte probe busy');
    busy=true;
    try{
      const config=parseByteProbeConfig(await readConfig(),now());
      reviewedDownloadTarget(url,[config.host]);
      const r=await retrieve(url,[config.host],mime);
      const current=parseByteProbeConfig(await readConfig(),now());
      if(current.host!==config.host||current.expiresAt!==config.expiresAt||r.bytes.length<1||r.bytes.length>MAX_IMAGE_BYTES||
        (r.mime!=='image/png'&&r.mime!=='image/jpeg')||(mime!==undefined&&r.mime!==mime))throw Error('byte probe rejected');
      return {bytesRetrieved:true,byteLength:r.bytes.length,sha256:createHash('sha256').update(r.bytes).digest('hex'),mime:r.mime,provenanceVerified:false,publicationEnabled:false};
    }finally{busy=false;}
  };
}
