// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline review for reusing the accepted ISSUED-04 asset. No transport,
// publication authorization or fabricated upload binding for a new plan.
import { createHash } from 'node:crypto';
import { encodeLinkedInCommentary } from './linkedin-little-text.ts';
import { inspectVerifiedIssuedReadiness } from './linkedin-image-readiness.ts';
import { ASSET_PILOT_FIXTURE_SHA256 } from './linkedin-image-asset-pilot.ts';
import { classifyRestImageAvailability,REST_IMAGE_POST_URL,REST_IMAGE_CONTRACT_VERSION } from './linkedin-rest-image-contract.ts';

export const issuedImagePostDraft=Object.freeze({
  commentary:"Estoy validando un flujo de integración entre ChatGPT y LinkedIn mediante Social Media Manager, un desarrollo propio orientado a gestionar publicaciones con control humano.\n\nLa prueba utiliza una imagen sintética y verifica el registro, la transferencia de archivos y la disponibilidad del recurso mediante la API de LinkedIn.\n\nEl objetivo es combinar automatización, trazabilidad, seguridad y accesibilidad, manteniendo la aprobación de cada publicación bajo control del usuario.\n\n#InteligenciaArtificial #Automatización #DesarrolloSoftware",
  altText:"Imagen sintética cuadrada con un patrón geométrico de tablero de ajedrez, utilizada para validar la transferencia de imágenes mediante la API.",
  visibility:'PUBLIC' as const,
  imageSha256:ASSET_PILOT_FIXTURE_SHA256,
  version:REST_IMAGE_CONTRACT_VERSION
});
const schema='issued-image-post-01-review-v1';
type Evidence=Awaited<ReturnType<typeof inspectVerifiedIssuedReadiness>>;
type Pins=Readonly<{sourceCommit:string;runtimeSha256:string}>;
type ReviewBinding=Readonly<{schema:typeof schema;evidence:Evidence;pins:Pins;expiresAt:number;hash:string}>;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const hex=/^[a-f0-9]{64}$/;
function validTime(n:number){return Number.isSafeInteger(n)&&n>0;}
export function createIssuedImagePostReview(evidence:Evidence,pins:Pins,expiresAt:number,now:number):ReviewBinding{
  if(!validTime(now)||!validTime(expiresAt)||expiresAt<=now||expiresAt-now>600000||
    !/^[a-f0-9]{40}$/.test(pins.sourceCommit)||!hex.test(pins.runtimeSha256)||
    !/^linkedin-personal:[a-f0-9]{64}$/.test(evidence.accountId)||!/^urn:li:image:[A-Za-z0-9_-]{1,128}$/.test(evidence.image)||
    !hex.test(evidence.uploadHash)||!hex.test(evidence.evidenceDigest)||!validTime(evidence.uploadedAt)||!validTime(evidence.historicalAvailableAt)||
    evidence.uploadedAt>evidence.historicalAvailableAt||evidence.historicalAvailableAt>now)throw Error('invalid review evidence');
  const e=Object.freeze({...evidence}),p=Object.freeze({...pins});
  return Object.freeze({schema,evidence:e,pins:p,expiresAt,hash:hash([schema,e.accountId,e.image,e.uploadHash,e.uploadedAt,e.evidenceDigest,e.historicalAvailableAt,
    p.sourceCommit,p.runtimeSha256,expiresAt,issuedImagePostDraft.commentary,issuedImagePostDraft.altText,issuedImagePostDraft.visibility,
    issuedImagePostDraft.imageSha256,issuedImagePostDraft.version])});
}
// Local preflight exposes no private provider identifiers or account hashes.
// The review digest is not a publish permit. A live controller will require
// a separately recorded human approval and interactive confirmation.
export async function prepareIssuedImagePostReview(root:string,pins:Pins,now=Date.now){
  const e=await inspectVerifiedIssuedReadiness(root,now);
  const r=createIssuedImagePostReview(e,pins,now()+600000,now());
  return Object.freeze({schema,reviewHash:r.hash,expiresAt:r.expiresAt,sourceCommit:pins.sourceCommit,runtimeSha256:pins.runtimeSha256,
    ...issuedImagePostDraft,historicalReadinessVerified:true,freshReadinessRequired:true,publicationEnabled:false,liveExecutionEnabled:false});
}
// Pure payload builder, never a transport. The future runtime must supply
// authenticated fresh observation and the actual privately validated evidence.
export function prepareIssuedImagePostPayload(input:{review:ReviewBinding;approvedHash:string;
  identity:Readonly<{subject:string;clientId:string}>;
  readiness:Readonly<{status:number;redirected:boolean;body:unknown;observedAt:number}>},now:number){
  const r=input.review,e=r.evidence;
  const check=createIssuedImagePostReview(e,r.pins,r.expiresAt,now);
  if(r.schema!==schema||r.hash!==check.hash||input.approvedHash!==check.hash)throw Error('approval binding denied');
  const {subject,clientId}=input.identity;
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(subject)||!clientId||clientId.length>256||/[\x00-\x20\x7f]/.test(clientId)||
    'linkedin-personal:'+hash([clientId,subject])!==e.accountId)throw Error('account mismatch');
  const author='urn:li:person:'+subject,o=input.readiness;
  if(!o||!validTime(o.observedAt)||o.observedAt<e.historicalAvailableAt||o.observedAt>now||now-o.observedAt>30000||
    classifyRestImageAvailability({image:e.image,owner:author,status:o.status,redirected:o.redirected,body:o.body})!=='available')
    throw Error('fresh availability required');
  const payload={author,commentary:encodeLinkedInCommentary(issuedImagePostDraft.commentary),visibility:issuedImagePostDraft.visibility,
    distribution:{feedDistribution:'MAIN_FEED',targetEntities:[],thirdPartyDistributionChannels:[]},
    content:{media:{id:e.image,altText:issuedImagePostDraft.altText}},lifecycleState:'PUBLISHED',isReshareDisabledByAuthor:false};
  return Object.freeze({url:REST_IMAGE_POST_URL,method:'POST' as const,headers:Object.freeze({'content-type':'application/json','linkedin-version':REST_IMAGE_CONTRACT_VERSION,'x-restli-protocol-version':'2.0.0'}),
    body:JSON.stringify(payload),contractOnly:true as const,publicationEnabled:false as const});
}
