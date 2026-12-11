// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Transport-neutral owner browser handler. Mount only behind exact Host/TLS ingress.
// The caller must enforce request/header byte limits and reject duplicate headers.
import type { OwnerSessionPort } from './owner-session.ts';
import { renderOwnerReview } from './owner-review.ts';
import type { LinkedInApprovalService } from '../service/linkedin-approval.ts';
import type { Context } from '../service/publication-service.ts';
const origin='https://social.kairoseth.com';
const cookieName='__Host-smm-owner';
const id=(s:string|null):s is string=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
const hash=(s:string|null):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const context:Context=Object.freeze({actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'owner-ui'});
type Request={method:string;url:string;origin?:string;cookie?:string;contentType?:string;body?:string};
type Reply={status:number;headers:Record<string,string>;body:string};
const security={
  'content-type':'text/html; charset=utf-8','cache-control':'no-store','referrer-policy':'strict-origin',
  'x-content-type-options':'nosniff','x-frame-options':'DENY',
  'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'permissions-policy':'camera=(), microphone=(), geolocation=()'
};
function reply(status:number,body:string,extra:Record<string,string>={}):Reply{return {status,headers:{...security,...extra},body};}
const page=(title:string,html:string)=>'<!doctype html><html lang="es"><meta charset="utf-8"><meta name="referrer" content="strict-origin"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+title+'</title><style>body{font:1rem/1.6 system-ui,sans-serif;max-width:40rem;margin:3rem auto;padding:1rem;color:#14251e}label{display:block}input,button{font:inherit;padding:.6rem;max-width:100%;margin:.5rem 0}button{background:#145b3e;color:white;border:0;border-radius:.4rem}button:focus-visible,input:focus-visible{outline:3px solid #1264a3;outline-offset:3px}</style><main><h1>'+title+'</h1>'+html+'</main></html>';
const denied=()=>reply(403,page('Acceso denegado','<p>La sesión, el permiso o la confirmación no son válidos. Vuelve a abrir la revisión.</p>'));
const unavailable=()=>reply(409,page('Operación no disponible','<p>El borrador puede haber caducado o haber sido aprobado previamente. No se ha realizado ningún envío desde esta página.</p>'));
function exact(p:URLSearchParams,keys:string[]){return [...p.keys()].length===keys.length&&keys.every(k=>p.getAll(k).length===1);}
function token(cookie:string|undefined){
  if(!cookie||cookie.length>4096)return undefined;
  const values=cookie.split(';').map(s=>s.trim()).filter(s=>s.startsWith(cookieName+'='));
  if(values.length!==1)return undefined;
  const t=values[0].slice(cookieName.length+1);return hash(t)?t:undefined;
}
const reviewPath=(d:string,p:string)=>'/owner/review?draftId='+d+'&planId='+p;
function loginPage(d:string,p:string){
  return reply(200,page('Acceso del propietario','<p>Inicia sesión con la clave exclusiva de aprobación. No es la clave de LinkedIn ni de ChatGPT.</p><form method="post" action="/owner/login"><input type="hidden" name="draftId" value="'+d+'"><input type="hidden" name="planId" value="'+p+'"><label for="password">Clave de aprobación</label><input id="password" type="password" name="password" autocomplete="current-password" maxlength="64" required><br><button type="submit">Acceder</button></form>'));
}
export class OwnerWeb{
  #sessions:OwnerSessionPort;
  #shared:boolean;
  #service:Pick<LinkedInApprovalService,'review'|'approve'> & {executionEnabled?:boolean};
  constructor(sessions:OwnerSessionPort,service:Pick<LinkedInApprovalService,'review'|'approve'> & {executionEnabled?:boolean},shared=false){this.#sessions=sessions;this.#service=service;this.#shared=shared;}
  async handle(r:Request):Promise<Reply>{
    if(r.url.length>2048||!r.url.startsWith('/owner/')||/[\\#\r\n]/.test(r.url))return denied();
    let u:URL;try{u=new URL(r.url,origin);}catch{return denied();}
    if(u.origin!==origin||u.pathname!==r.url.split('?')[0])return denied();
    const t=token(r.cookie);
    try{
      if(r.method==='GET'&&u.pathname==='/owner/review'&&!r.body){
        // Only the known ChatGPT attribution parameter is tolerated on the read-only entry route.
        // Redirect to a canonical URL before any authentication, review or challenge issuance.
        if(exact(u.searchParams,['draftId','planId','utm_source'])&&u.searchParams.get('utm_source')==='chatgpt.com'){
          const d=u.searchParams.get('draftId'),p=u.searchParams.get('planId');
          if(!id(d)||!id(p))return denied();
          return reply(303,'',{location:reviewPath(d,p)});
        }
        if(!exact(u.searchParams,['draftId','planId']))return denied();
        const d=u.searchParams.get('draftId'),p=u.searchParams.get('planId');
        if(!id(d)||!id(p))return denied();
        if(!this.#sessions.authenticated(t))return loginPage(d,p);
        const preview=await this.#service.review(context,d,p);
        const csrf=this.#sessions.issue(t,preview);
        return reply(200,renderOwnerReview(preview,csrf));
      }
      if(r.method!=='POST'||u.search||r.origin!==origin||!/^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/i.test(r.contentType??'')||typeof r.body!=='string'||Buffer.byteLength(r.body)>4096)return denied();
      const f=new URLSearchParams(r.body);
      if(u.pathname==='/owner/login'&&exact(f,['draftId','planId','password'])){
        const d=f.get('draftId'),p=f.get('planId');if(!id(d)||!id(p))return denied();
        const s=await this.#sessions.login(f.get('password')??'');
        if(!s)return denied();
        return reply(303,'',{location:reviewPath(d,p),'set-cookie':cookieName+'='+s+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=600'});
      }
      if(u.pathname==='/owner/approve'&&exact(f,['draftId','planId','hash','csrf','confirm'])){
        const d=f.get('draftId'),p=f.get('planId'),h=f.get('hash'),csrf=f.get('csrf');
        if(!id(d)||!id(p)||!hash(h)||!hash(csrf)||f.get('confirm')!=='yes'||!this.#sessions.consume(t,csrf,{draftId:d,planId:p,hash:h}))return denied();
        await this.#service.approve(context,d,p,h);
        if(!this.#shared)this.#sessions.logout(t);
        return reply(200,page('Publicación aprobada','<p>La aprobación está registrada. Esta página no ha publicado nada.</p>'+(this.#service.executionEnabled?'<p>Vuelve a ChatGPT para solicitar la publicación antes de la caducidad.</p>':'<p>La publicación está desactivada en este modo de revisión. Esta aprobación no puede ejecutar un envío real.</p>')+''),this.#shared?{}:{'set-cookie':cookieName+'=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0'});
      }
      return denied();
    }catch{return unavailable();}
  }
}
