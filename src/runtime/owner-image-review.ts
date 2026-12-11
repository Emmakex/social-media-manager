// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline owner-review candidate. No route registration, session creation or approval write.
// Caller MUST authenticate owner, resolve current account, load the server-owned plan,
// issue a one-time challenge bound to this plan/hash and enforce the response headers.
import { parseImagePlan,parseImageDescriptor,imagePlanHash,assertImageBytes,type ImagePlan } from '../core/linkedin-image-plan.ts';
import type { PrivateImageStore } from '../storage/private-image-store.ts';
import type { Context } from '../service/publication-service.ts';
const workspace='smm-owner-workspace',actor='smm-owner';
const hex=(s:string)=>/^[a-f0-9]{64}$/.test(s);
const h=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export const IMAGE_REVIEW_HEADERS=Object.freeze({
  'content-type':'text/html; charset=utf-8','cache-control':'no-store','referrer-policy':'strict-origin',
  'x-content-type-options':'nosniff','x-frame-options':'DENY',
  'content-security-policy':"default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'permissions-policy':'camera=(), microphone=(), geolocation=()'
});
export async function loadOwnerImageReview(context:Context,rawPlan:unknown,currentAccountId:string,store:Pick<PrivateImageStore,'read'>,now=Date.now){
  if(context.actorId!==actor||context.workspaceId!==workspace||context.channel!=='owner-ui')throw Error('forbidden review');
  const plan=parseImagePlan(rawPlan);
  const checkClock=()=>{
    const n=now();if(!Number.isSafeInteger(n)||n<=0||plan.expiresAt<=n)throw Error('expired review');return n;
  };
  checkClock();
  if(plan.accountId!==currentAccountId)throw Error('account mismatch');
  const result=await store.read(workspace,plan.image.assetId);
  if(result.meta.workspaceId!==workspace||result.meta.expiresAt<plan.expiresAt||
     JSON.stringify(parseImageDescriptor(result.meta.image))!==JSON.stringify(plan.image))throw Error('asset binding mismatch');
  const bytes=Buffer.from(result.bytes);
  assertImageBytes(plan.image,bytes);
  checkClock();
  return {plan,hash:imagePlanHash(plan),bytes};
}
export function renderOwnerImageReview(review:{plan:ImagePlan;hash:string;bytes:Uint8Array},csrf:string,now=Date.now(),purpose:'review'|'execution'='review'){
  const p=parseImagePlan(review.plan);
  if(!hex(csrf)||!hex(review.hash)||imagePlanHash(p)!==review.hash||!Number.isSafeInteger(now)||now<=0||p.expiresAt<=now)throw Error('invalid review');
  const bytes=Buffer.from(review.bytes);
  assertImageBytes(p.image,bytes);
  const a=p.image;
  const src='data:'+a.mime+';base64,'+bytes.toString('base64');
  const expires=new Date(p.expiresAt).toISOString();
  const execution=purpose==='execution';
  const action=execution?'/owner/image/authorize-execution':'/owner/image/approve';
  const confirmValue=execution?'publish':'yes';
  const button=execution?'Autorizar una publicación pública':'Registrar revisión de imagen';
  const note=execution?'Esta autorización permite una única publicación posterior desde el MCP. No envía contenido ahora.':'Esta revisión no publica. La publicación multimedia permanece desactivada.';

  // Inline exact normalized bytes: no external image, URL or tracking request.
  // Distinct proposed action prevents image approval through the existing text route.
  const body='<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="strict-origin"><title>Revisar imagen y texto | Social Media Manager</title><style>body{font:1rem/1.6 system-ui,sans-serif;background:#f3f5f4;color:#14251e;margin:0}main{max-width:48rem;margin:auto;padding:2rem 1rem}article{background:white;border:1px solid #c5d2ca;border-radius:1rem;padding:1.5rem}pre,code{white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}figure{margin:0}img{display:block;max-width:100%;height:auto;border-radius:.5rem}button{background:#145b3e;color:white;font:inherit;padding:.75rem 1rem;border:0;border-radius:.5rem}button:focus-visible,input:focus-visible{outline:3px solid #1264a3;outline-offset:3px}label{display:block;margin:1rem 0}small{color:#42554b}</style><main><h1>Revisar publicación con imagen</h1><p>LinkedIn personal · Visibilidad pública</p><article><h2>Texto exacto</h2><pre>'+h(p.text)+'</pre><h2>Imagen exacta normalizada</h2><figure><img src="'+src+'" alt="'+h(a.altText)+'" width="'+a.width+'" height="'+a.height+'"><figcaption>'+a.width+' × '+a.height+' píxeles · '+a.byteLength+' bytes</figcaption></figure><p>Texto alternativo: '+(a.altText?h(a.altText):'No indicado')+'</p><p>Caduca: <time datetime="'+expires+'">'+expires+'</time> (UTC)</p><p><small>Huella del plan: <code>'+review.hash+'</code></small></p><p><small>SHA-256 de la imagen: <code>'+a.sha256+'</code></small></p><form method="post" action="'+action+'"><input type="hidden" name="draftId" value="'+p.draftId+'"><input type="hidden" name="planId" value="'+p.planId+'"><input type="hidden" name="hash" value="'+review.hash+'"><input type="hidden" name="csrf" value="'+csrf+'"><label><input type="checkbox" name="confirm" value="'+confirmValue+'" required> Confirmo el texto, la imagen, su descripción alternativa, la cuenta personal y su visibilidad pública.</label><button type="submit">'+button+'</button></form><p><small>'+note+'</small></p></article></main></html>';
  return {status:200,headers:IMAGE_REVIEW_HEADERS,body};
}
