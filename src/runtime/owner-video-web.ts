// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Unmounted review-only browser adapter. Exact Host/TLS and header bounds
// must be enforced by trusted ingress. Optional broker-backed playback; no execution or public route.
import type { OwnerSessionPort } from './owner-session.ts';
import type { VideoCleanupService } from '../service/video-cleanup-service.ts';
import type { VideoReceiveService } from '../service/video-receive-service.ts';
import type { VideoPublication } from '../service/video-publication.ts';
import type { OwnerVideoReviewService } from '../service/owner-video-review.ts';
import type { Context } from '../service/publication-service.ts';
import type { createVideoUploadApprovalService } from '../service/video-upload-approval-service.ts';
import type { OwnerVideoPreviewCandidate } from './owner-video-preview-candidate.ts';
const origin='https://social.kairoseth.com',cookieName='__Host-smm-owner';
const context:Context=Object.freeze({actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'owner-ui'});
const id=(s:string|null):s is string=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
const hex=(s:string|null):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const h=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const headers=Object.freeze({'content-type':'text/html; charset=utf-8','cache-control':'no-store','referrer-policy':'strict-origin',
  'x-content-type-options':'nosniff','x-frame-options':'DENY','content-security-policy':"default-src 'none'; media-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'permissions-policy':'camera=(), microphone=(), geolocation=()'});
const page=(title:string,body:string)=>'<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="strict-origin"><title>'+title+'</title><style>body{font:1rem/1.6 system-ui,sans-serif;background:#f3f5f4;color:#14251e;max-width:48rem;margin:2rem auto;padding:1rem}article{background:white;border:1px solid #c5d2ca;border-radius:1rem;padding:1.5rem}video{display:block;width:100%;max-height:70vh;background:#000;border-radius:.5rem}pre,code{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere}label{display:block;margin:1rem 0}input,button{font:inherit}button{background:#145b3e;color:white;border:0;padding:.75rem 1rem;border-radius:.5rem}button:focus-visible,input:focus-visible{outline:3px solid #1264a3;outline-offset:3px}</style><main><h1>'+title+'</h1><article>'+body+'</article></main></html>';
const reply=(status:number,body:string,extra:Record<string,string>={})=>({status,headers:{...headers,...extra},body});
const denied=()=>reply(403,page('Acceso denegado','<p>La sesión o solicitud no es válida.</p>'));
const unavailable=()=>reply(409,page('Revisión no disponible','<p>Consulta el estado antes de continuar. No se ha enviado ninguna publicación.</p>'));
const exact=(f:URLSearchParams,keys:string[])=>[...f.keys()].length===keys.length&&keys.every(k=>f.getAll(k).length===1);
const path=(d:string,p:string)=>'/owner/video/review?draftId='+d+'&planId='+p;
const hidden=(key:string,value:string)=>'<input type="hidden" name="'+h(key)+'" value="'+h(value)+'">';
const ids=(d:string,p:string)=>hidden('draftId',d)+hidden('planId',p);
function token(cookie:string|undefined){
  if(!cookie||cookie.length>4096)return undefined;
  const found=cookie.split(';').map(x=>x.trim()).filter(x=>x.split('=',1)[0].trim()===cookieName);
  if(found.length!==1||!found[0].startsWith(cookieName+'='))return undefined;
  const t=found[0].slice(cookieName.length+1);return hex(t)?t:undefined;
}
type Request={method:string;url:string;origin?:string;cookie?:string;contentType?:string;body?:string;range?:string;fetchSite?:string;signal?:AbortSignal};
type Review=Awaited<ReturnType<OwnerVideoReviewService['review']>>;
function render(r:Review,playback:boolean,publish=false){
  if(!id(r.draftId)||!id(r.planId)||!hex(r.hash)||!hex(r.csrf)||!hex(r.video.sha256)||
    r.publicationEnabled!==false||r.visibility!=='PUBLIC'||r.account!=='linkedin-personal')throw Error('invalid review');
  const media='/owner/video/media?'+new URLSearchParams({draftId:r.draftId,planId:r.planId,hash:r.hash});
  const player=playback?'<video controls playsinline preload="metadata" src="'+h(media)+'"></video><p>Reproducción privada del archivo original.</p>':'<p>Esta pantalla comprueba la identidad del archivo; todavía no permite reproducirlo.</p>';
  return page('Revisar publicación con vídeo','<p>LinkedIn personal · Visibilidad pública</p><h2>Título</h2><pre>'+h(r.title)+'</pre><h2>Texto exacto</h2><pre>'+h(r.text)+'</pre><h2>Archivo validado y subido</h2><p>'+r.video.byteLength+' bytes</p><p>SHA-256: <code>'+h(r.video.sha256)+'</code></p>'+player+'<p>Caduca: '+h(new Date(r.expiresAt).toISOString())+'</p><p>Huella de revisión: <code>'+h(r.hash)+'</code></p><form method="post" action="/owner/video/approve">'+ids(r.draftId,r.planId)+hidden('hash',r.hash)+hidden('csrf',r.csrf)+(publish?'<label><input type="checkbox" name="confirm" value="publish-once" required> Autorizo publicar este vídeo, título y texto íntegro en mi LinkedIn público una sola vez.</label><button type="submit">Autorizar publicación</button></form><p>La autorización no envía la publicación. Vuelve a ChatGPT y solicita publicarla.</p>':'<label><input type="checkbox" name="confirm" value="yes" required> Confirmo el texto, título, archivo identificado y cuenta pública.</label><button type="submit">Registrar revisión</button></form><p>Esta revisión no autoriza ni realiza la publicación.</p>'));
}
export class OwnerVideoWeb{
  #sessions:OwnerSessionPort;
  #service:Pick<OwnerVideoReviewService,'review'|'approve'>;
  #preview?:Pick<OwnerVideoPreviewCandidate,'range'>;
  #publication?:VideoPublication;
  #receive?:VideoReceiveService;
  #cleanup?:VideoCleanupService;
  #upload?:{service:ReturnType<typeof createVideoUploadApprovalService>;preview:Pick<OwnerVideoPreviewCandidate,'range'>};
  constructor(sessions:OwnerSessionPort,service:Pick<OwnerVideoReviewService,'review'|'approve'>,preview?:Pick<OwnerVideoPreviewCandidate,'range'>,upload?:{service:ReturnType<typeof createVideoUploadApprovalService>;preview:Pick<OwnerVideoPreviewCandidate,'range'>},publication?:VideoPublication,receive?:VideoReceiveService,cleanup?:VideoCleanupService){this.#cleanup=cleanup;this.#sessions=sessions;this.#service=service;this.#preview=preview;this.#upload=upload;this.#publication=publication;this.#receive=receive;}
  async handle(r:Request){
    if(r.url.length>2048||!r.url.startsWith('/owner/video/')||/[\\#\r\n]/.test(r.url))return denied();
    let u:URL;try{u=new URL(r.url,origin);}catch{return denied();}
    if(u.origin!==origin||u.pathname!==r.url.split('?')[0])return denied();
    const t=token(r.cookie);
    try{
      if(u.pathname.startsWith('/owner/video/cleanup/')){
        if(!this.#cleanup||!r.signal||r.signal.aborted)return denied();
        const service=this.#cleanup,signal=r.signal,reviewPath=(p:string)=>'/owner/video/cleanup/review?planId='+p;
        if(r.method==='GET'&&u.pathname==='/owner/video/cleanup/review'&&!r.body){
          const p=u.searchParams.get('planId');if(!id(p))return denied();
          if(exact(u.searchParams,['planId','utm_source'])&&u.searchParams.get('utm_source')==='chatgpt.com')return reply(303,'',{location:reviewPath(p)});
          if(!exact(u.searchParams,['planId']))return denied();
          if(!t||!this.#sessions.authenticated(t))return reply(200,page('Acceso a limpieza privada','<form method="post" action="/owner/video/cleanup/login">'+hidden('planId',p)+'<label for="password">Clave del propietario</label><input id="password" type="password" name="password" maxlength="64" autocomplete="current-password" required><button type="submit">Acceder</button></form>'));
          const v=await service.review(context,t,p,signal);
          if(!this.#sessions.authenticated(t)||v.planId!==p||!hex(v.hash)||!hex(v.csrf)||!hex(v.sha256)||v.publicationEnabled!==false)return denied();
          return reply(200,page('Autorizar eliminación local','<p>Se eliminará exclusivamente la copia temporal validada en OVH. No se eliminará ninguna publicación ni activo de LinkedIn. Conserva tu original. Los registros de operaciones permanecerán.</p><p>'+v.byteLength+' bytes</p><p>SHA-256: <code>'+h(v.sha256)+'</code></p><p>Caduca: '+h(new Date(v.expiresAt).toISOString())+'</p><form method="post" action="/owner/video/cleanup/approve">'+hidden('planId',p)+hidden('hash',v.hash)+hidden('csrf',v.csrf)+'<label><input type="checkbox" name="confirm" value="discard-local-only" required> Autorizo eliminar exclusivamente esta copia local, aunque no esté publicada.</label><button type="submit">Autorizar limpieza</button></form>'));
        }
        if(r.method!=='POST'||u.search||r.origin!==origin||!/^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/i.test(r.contentType??'')||typeof r.body!=='string'||Buffer.byteLength(r.body)>4096)return denied();
        const f=new URLSearchParams(r.body),p=f.get('planId');if(!id(p))return denied();
        if(u.pathname==='/owner/video/cleanup/login'&&exact(f,['planId','password'])){
          const s=await this.#sessions.login(f.get('password')??'');if(!s)return denied();
          return reply(303,'',{location:reviewPath(p),'set-cookie':cookieName+'='+s+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=600'});
        }
        if(u.pathname==='/owner/video/cleanup/approve'&&exact(f,['planId','hash','csrf','confirm'])){
          const hash=f.get('hash'),csrf=f.get('csrf');
          if(!t||!this.#sessions.authenticated(t)||!hex(hash)||!hex(csrf)||f.get('confirm')!=='discard-local-only')return denied();
          const v=await service.approve(context,t,p,hash,csrf,'discard-local-only',signal);
          if(v.planId!==p||v.state!=='cleanup-approved')return denied();
          return reply(200,page('Limpieza autorizada','<p>Vuelve a ChatGPT y solicita liberar el espacio. Esta página no ha eliminado nada.</p>'));
        }
        return denied();
      }
      if(u.pathname.startsWith('/owner/video/receive/')){
        if(!this.#receive||!r.signal||r.signal.aborted)return denied();
        const service=this.#receive,reviewPath=(p:string)=>'/owner/video/receive/review?planId='+p;
        if(r.method==='GET'&&u.pathname==='/owner/video/receive/review'&&!r.body){
          const p=u.searchParams.get('planId');if(!id(p))return denied();
          if(exact(u.searchParams,['planId','utm_source'])&&u.searchParams.get('utm_source')==='chatgpt.com')return reply(303,'',{location:reviewPath(p)});
          if(!exact(u.searchParams,['planId']))return denied();
          if(!t||!this.#sessions.authenticated(t))return reply(200,page('Acceso a recepción privada','<form method="post" action="/owner/video/receive/login">'+hidden('planId',p)+'<label for="password">Clave del propietario</label><input id="password" type="password" name="password" maxlength="64" autocomplete="current-password" required><button type="submit">Acceder</button></form>'));
          const v=await service.review(context,t,p);
          if(!this.#sessions.authenticated(t)||v.planId!==p||!hex(v.hash)||!hex(v.csrf)||!hex(v.sha256)||v.publicationEnabled!==false)return denied();
          return reply(200,page('Autorizar recepción privada','<p>La huella y tamaño identifican el archivo. Solo se almacenará y validará en el servidor privado después de autorizar; no se enviará a LinkedIn.</p><p>'+v.byteLength+' bytes</p><p>SHA-256: <code>'+h(v.sha256)+'</code></p><p>Caduca: '+h(new Date(v.expiresAt).toISOString())+'</p><form method="post" action="/owner/video/receive/approve">'+hidden('planId',p)+hidden('hash',v.hash)+hidden('csrf',v.csrf)+'<label><input type="checkbox" name="confirm" value="receive-only" required> Autorizo recibir exclusivamente este archivo.</label><button type="submit">Autorizar recepción</button></form>'));
        }
        if(r.method!=='POST'||u.search||r.origin!==origin||!/^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/i.test(r.contentType??'')||
          typeof r.body!=='string'||Buffer.byteLength(r.body)>4096)return denied();
        const f=new URLSearchParams(r.body),p=f.get('planId');if(!id(p))return denied();
        if(u.pathname==='/owner/video/receive/login'&&exact(f,['planId','password'])){
          const s=await this.#sessions.login(f.get('password')??'');if(!s)return denied();
          return reply(303,'',{location:reviewPath(p),'set-cookie':cookieName+'='+s+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=600'});
        }
        if(u.pathname==='/owner/video/receive/approve'&&exact(f,['planId','hash','csrf','confirm'])){
          const hash=f.get('hash'),csrf=f.get('csrf');
          if(!t||!this.#sessions.authenticated(t)||!hex(hash)||!hex(csrf)||f.get('confirm')!=='receive-only')return denied();
          const v=await service.approve(context,t,p,hash,csrf,'receive-only');
          if(v.planId!==p||v.state!=='receive-approved')return denied();
          return reply(200,page('Recepción autorizada','<p>Vuelve a ChatGPT y solicita recibir el MP4. Esta página no ha transferido ni publicado nada.</p>'));
        }
        return denied();
      }
      if(u.pathname.startsWith('/owner/video/upload/')){
        if(!this.#upload||!r.signal||r.signal.aborted)return denied();
        const service=this.#upload.service,signal=r.signal;
        const uploadPath=(p:string)=>'/owner/video/upload/review?planId='+p;
        if(r.method==='GET'&&u.pathname==='/owner/video/upload/review'&&!r.body){
          const p=u.searchParams.get('planId');
          if(!id(p))return denied();
          if(exact(u.searchParams,['planId','utm_source'])&&u.searchParams.get('utm_source')==='chatgpt.com')return reply(303,'',{location:uploadPath(p)});
          if(!exact(u.searchParams,['planId']))return denied();
          if(!t||!this.#sessions.authenticated(t))return reply(200,page('Acceso a la autorización de subida','<form method="post" action="/owner/video/upload/login">'+hidden('planId',p)+'<label for="password">Clave del propietario</label><input id="password" type="password" name="password" maxlength="64" autocomplete="current-password" required><button type="submit">Acceder</button></form>'));
          const v=await service.review(context,t,p,signal);
          if(!this.#sessions.authenticated(t)||v.planId!==p||!hex(v.hash)||!hex(v.csrf)||!hex(v.sha256)||v.publicationEnabled!==false)return denied();
          const media='/owner/video/upload/media?'+new URLSearchParams({planId:p,hash:v.hash});
          return reply(200,page('Autorizar únicamente la subida','<p>LinkedIn personal · El archivo se transferirá a LinkedIn, sin crear una publicación.</p><video controls playsinline preload="metadata" src="'+h(media)+'"></video><p>'+v.byteLength+' bytes</p><p>SHA-256: <code>'+h(v.sha256)+'</code></p><p>Caduca: '+h(new Date(v.expiresAt).toISOString())+'</p><form method="post" action="/owner/video/upload/approve">'+hidden('planId',p)+hidden('hash',v.hash)+hidden('csrf',v.csrf)+'<label><input type="checkbox" name="confirm" value="upload-only" required> Autorizo transferir este vídeo a LinkedIn, sin publicar.</label><button type="submit">Autorizar subida</button></form>'));
        }
        if(r.method==='GET'&&u.pathname==='/owner/video/upload/media'&&!r.body){
          const p=u.searchParams.get('planId'),hash=u.searchParams.get('hash');
          if(!id(p)||!hex(hash)||!t||!this.#sessions.authenticated(t)||!exact(u.searchParams,['planId','hash'])||
            (r.origin!==undefined&&r.origin!==origin)||(r.fetchSite!==undefined&&r.fetchSite!=='same-origin')||typeof r.range!=='string')return denied();
          const result=await this.#upload.preview.range({context,token:t,draftId:p,planId:p,hash,range:r.range,signal});
          if(signal.aborted||!this.#sessions.authenticated(t))return denied();return result;
        }
        if(r.method!=='POST'||u.search||r.origin!==origin||!/^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/i.test(r.contentType??'')||
          typeof r.body!=='string'||Buffer.byteLength(r.body)>4096)return denied();
        const f=new URLSearchParams(r.body),p=f.get('planId');
        if(!id(p))return denied();
        if(u.pathname==='/owner/video/upload/login'&&exact(f,['planId','password'])){
          const s=await this.#sessions.login(f.get('password')??'');
          if(!s)return denied();
          return reply(303,'',{location:uploadPath(p),'set-cookie':cookieName+'='+s+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=600'});
        }
        if(u.pathname==='/owner/video/upload/approve'&&exact(f,['planId','hash','csrf','confirm'])){
          const hash=f.get('hash'),csrf=f.get('csrf');
          if(!t||!this.#sessions.authenticated(t)||!hex(hash)||!hex(csrf)||f.get('confirm')!=='upload-only')return denied();
          const v=await service.approve(context,t,p,hash,csrf,'upload-only',signal);
          if(v.planId!==p||v.hash!==hash||v.state!=='upload-approved'||v.publicationEnabled!==false)return denied();
          return reply(200,page('Subida autorizada','<p>Vuelve a ChatGPT y solicita iniciar la subida. Esta página no ha enviado el archivo ni ha publicado nada.</p>'));
        }
        return denied();
      }
      if(r.method==='GET'&&u.pathname==='/owner/video/media'&&!r.body){
        const d=u.searchParams.get('draftId'),p=u.searchParams.get('planId'),hash=u.searchParams.get('hash');
        if(!this.#preview||!t||!this.#sessions.authenticated(t)||!id(d)||!id(p)||!hex(hash)||
          !exact(u.searchParams,['draftId','planId','hash'])||
          (r.origin!==undefined&&r.origin!==origin)||(r.fetchSite!==undefined&&r.fetchSite!=='same-origin')||
          typeof r.range!=='string'||!r.signal||r.signal.aborted)return denied();
        const result=await this.#preview.range({context,token:t,draftId:d,planId:p,hash,range:r.range,signal:r.signal});
        if(r.signal.aborted||!this.#sessions.authenticated(t))return denied();
        return result;
      }
      if(r.method==='GET'&&u.pathname==='/owner/video/review'&&!r.body){
        const d=u.searchParams.get('draftId'),p=u.searchParams.get('planId');
        if(!id(d)||!id(p))return denied();
        if(exact(u.searchParams,['draftId','planId','utm_source'])&&u.searchParams.get('utm_source')==='chatgpt.com')return reply(303,'',{location:path(d,p)});
        if(!exact(u.searchParams,['draftId','planId']))return denied();
        if(!t||!this.#sessions.authenticated(t))return reply(200,page('Acceso a la revisión de vídeo','<form method="post" action="/owner/video/login">'+ids(d,p)+'<label for="password">Clave del propietario</label><input id="password" type="password" name="password" maxlength="64" autocomplete="current-password" required><button type="submit">Acceder</button></form>'));
        const v=await (this.#publication??this.#service).review(context,t,d,p);
        if(!this.#sessions.authenticated(t)||v.draftId!==d||v.planId!==p)return denied();
        return reply(200,render(v,this.#preview!==undefined,this.#publication!==undefined));
      }
      if(r.method!=='POST'||u.search||r.origin!==origin||!/^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/i.test(r.contentType??'')||
        typeof r.body!=='string'||Buffer.byteLength(r.body)>4096)return denied();
      const f=new URLSearchParams(r.body),d=f.get('draftId'),p=f.get('planId');
      if(!id(d)||!id(p))return denied();
      if(u.pathname==='/owner/video/login'&&exact(f,['draftId','planId','password'])){
        const s=await this.#sessions.login(f.get('password')??'');
        if(!s)return denied();
        return reply(303,'',{location:path(d,p),'set-cookie':cookieName+'='+s+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=600'});
      }
      if(u.pathname==='/owner/video/approve'&&exact(f,['draftId','planId','hash','csrf','confirm'])){
        const hash=f.get('hash'),csrf=f.get('csrf');
        if(!t||!this.#sessions.authenticated(t)||!hex(hash)||!hex(csrf))return denied();
        if(this.#publication){
          if(f.get('confirm')!=='publish-once')return denied();
          const a=await this.#publication.approve(context,t,d,p,hash,csrf,'publish-once');
          if(a.state!=='publication-approved'||a.hash!==hash)return denied();
          return reply(200,page('Publicación autorizada','<p>Vuelve a ChatGPT y solicita publicar. Esta página no ha enviado nada a LinkedIn.</p>'));
        }
        if(f.get('confirm')!=='yes')return denied();
        const e=await this.#service.approve(context,t,d,p,hash,csrf,'yes');
        if(e.state!=='reviewed'||e.executionEligible!==false||e.draftId!==d||e.planId!==p||e.hash!==hash)throw Error('invalid evidence');
        return reply(200,page('Revisión registrada','<p>La revisión está registrada. No se ha enviado contenido a LinkedIn. La ejecución sigue desactivada.</p>'));
      }
      return denied();
    }catch{return unavailable();}
  }
}
