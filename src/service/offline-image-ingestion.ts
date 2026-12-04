// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline ingestion contract. Caller must supply a trusted, sandboxed,
// deadline- and output-bounded normalizer runner. No public runtime wiring.
import { MAX_IMAGE_BYTES,MAX_IMAGE_PIXELS,type ImageDescriptor } from '../core/linkedin-image-plan.ts';
import { MAX_ASSET_TTL_MS,type PrivateImageStore } from '../storage/private-image-store.ts';
const workspace='smm-owner-workspace';
const maxHeader=256;
export const MAX_NORMALIZER_OUTPUT=MAX_IMAGE_BYTES+maxHeader+1;
const png=Buffer.from([137,80,78,71,13,10,26,10]);
const jpegStart=Buffer.from([255,216]),jpegEnd=Buffer.from([255,217]);
const pos=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n)&&n>0;
type Normalized=Readonly<{bytes:Buffer;mime:ImageDescriptor['mime'];width:number;height:number}>;
export type NormalizerRunner=(input:Buffer)=>Promise<Uint8Array>;
export function parseNormalizerOutput(output:Uint8Array):Normalized{
  if(!(output instanceof Uint8Array)||output.byteLength>MAX_NORMALIZER_OUTPUT||output.byteLength<2)throw Error('invalid normalizer output');
  const snapshot=Buffer.from(output);
  const end=snapshot.indexOf(10);
  if(end<1||end>maxHeader||end===snapshot.length-1)throw Error('invalid normalizer header');
  const header=snapshot.subarray(0,end).toString('utf8');
  let meta:unknown;
  try{meta=JSON.parse(header);}catch{throw Error('invalid normalizer header');}
  if(!meta||typeof meta!=='object'||Array.isArray(meta))throw Error('invalid normalizer metadata');
  const m=meta as Record<string,unknown>;
  const {mime,width,height,byteLength}=m;
  if((mime!=='image/jpeg'&&mime!=='image/png')||!pos(width)||!pos(height)||width>MAX_IMAGE_PIXELS/height||
     !pos(byteLength)||byteLength>MAX_IMAGE_BYTES||snapshot.length-end-1!==byteLength||
     header!==JSON.stringify({mime,width,height,byteLength}))throw Error('invalid normalizer metadata');
  // Canonical header comparison rejects duplicate, extra and noncanonical fields.
  const bytes=Buffer.from(snapshot.subarray(end+1));
  if(mime==='image/png'?!bytes.subarray(0,8).equals(png):
     !bytes.subarray(0,2).equals(jpegStart)||!bytes.subarray(-2).equals(jpegEnd))throw Error('normalizer format mismatch');
  // Signatures are defense in depth; only the trusted worker establishes decoding validity.
  return Object.freeze({bytes,mime,width,height});
}
export class OfflineImageIngestion{
  #busy=false;
  #runner:NormalizerRunner;
  #store:Pick<PrivateImageStore,'putNormalized'>;
  constructor(runner:NormalizerRunner,store:Pick<PrivateImageStore,'putNormalized'>){this.#runner=runner;this.#store=store;}
  async ingest(workspaceId:string,input:Uint8Array,altText:string,ttlMs:number){
    if(workspaceId!==workspace||!(input instanceof Uint8Array)||input.byteLength<1||input.byteLength>MAX_IMAGE_BYTES||
       typeof altText!=='string'||Array.from(altText).length>1000||/[\p{Cf}\p{Cs}\x00-\x08\x0b-\x1f\x7f-\x9f]/u.test(altText)||
       !pos(ttlMs)||ttlMs>MAX_ASSET_TTL_MS)throw Error('invalid image ingestion');
    if(this.#busy)throw Error('image ingestion busy');
    this.#busy=true;
    try{
      const data=await this.#runner(Buffer.from(input));
      const normalized=parseNormalizerOutput(data);
      return await this.#store.putNormalized(workspace,{...normalized,altText},ttlMs);
    }finally{this.#busy=false;}
  }
}
