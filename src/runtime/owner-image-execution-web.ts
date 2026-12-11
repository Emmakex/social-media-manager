// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Separate execution authorization browser boundary. Not registered in the public gateway.
// Caller must enforce exact Host, trusted TLS, header/body bounds and cookie stripping.
import type { OwnerSessionPort } from './owner-session.ts';
import type { createOwnerImageExecutionAuthority } from '../service/owner-image-execution-authority.ts';
type Authority=ReturnType<typeof createOwnerImageExecutionAuthority>;
import type { Context } from '../service/publication-service.ts';
import { IMAGE_UNIFIED_ORIGIN } from './image-unified-routing.ts';
const origin='https://social.kairoseth.com';
const legacyCookie='__Host-smm-image-execution-owner';
const sharedCookie='__Host-smm-owner';
const context:Context=Object.freeze({actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'owner-ui'});
const id=(s:string|null):s is string=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
const hash=(s:string|null):s is string=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
type Request={method:string;url:string;origin?:string;cookie?:string;contentType?:string;body?:string};
type Reply={status:number;headers:Record<string,string>;body:string};
const headers={
  'content-type':'text/html; charset=utf-8','cache-control':'no-store','referrer-policy':'strict-origin',
  'x-content-type-options':'nosniff','x-frame-options':'DENY',
  'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'permissions-policy':'camera=(), microphone=(), geolocation=()'
};
const reply=(status:number,body:string,extra:Record<string,string>={}):Reply=>({status,headers:{...headers,...extra},body});
const page=(title:string,body:string)=>'<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="referrer" content="strict-origin"><title>'+title+'</title><style>body{font:1rem/1.6 system-ui,sans-serif;max-width:40rem;margin:3rem auto;padding:1rem;color:#14251e}label{display:block}input,button{font:inherit;padding:.6rem;max-width:100%;margin:.5rem 0}button{background:#145b3e;color:white;border:0;border-radius:.4rem}button:focus-visible,input:focus-visible{outline:3px solid #1264a3;outline-offset:3px}</style><main><h1>'+title+'</h1>'+body+'</main></html>';
const denied=()=>reply(403,page('Acceso denegado','<p>La sesión o la confirmación no son válidas.</p>'));
const unavailable=()=>reply(409,page('Autorización no disponible','<p>La autorización no está disponible o su resultado es incierto. Consulta el estado; no repitas automáticamente. Esta página no publica.</p>'));
const exact=(f:URLSearchParams,keys:string[])=>[...f.keys()].length===keys.length&&keys.every(k=>f.getAll(k).length===1);
const path=(d:string,p:string)=>'/owner/image/execution-review?draftId='+d+'&planId='+p;
const cookieAttrs='; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=';
function sessionToken(cookie:string|undefined,cookieName:string){
  if(!cookie||cookie.length>4096)return undefined;
  const values=cookie.split(';').map(x=>x.trim()).filter(x=>x.split('=',1)[0].trim()===cookieName);
  if(values.length!==1||!values[0].startsWith(cookieName+'='))return undefined;
  const token=values[0].slice(cookieName.length+1);return hash(token)?token:undefined;
}
function loginPage(d:string,p:string){
  return reply(200,page('Acceso a la autorización de publicación','<p>Utiliza la clave del propietario.</p><form method="post" action="/owner/image/execution-login"><input type="hidden" name="draftId" value="'+d+'"><input type="hidden" name="planId" value="'+p+'"><label for="password">Clave del propietario</label><input id="password" type="password" name="password" autocomplete="current-password" maxlength="64" required><button type="submit">Acceder</button></form>'));
}
export class OwnerImageExecutionWeb{
  #sessions:OwnerSessionPort;
  #shared:boolean;
  #service:Pick<Authority,'review'|'authorize'>;
  #origin:string;
  constructor(sessions:OwnerSessionPort,service:Pick<Authority,'review'|'authorize'>,labOrigin?:string,shared=false){
    // Alternative origins are the fixed multimedia host or explicit HTTPS loopback fixture.
    // Never derive this from Host, Origin or forwarded request headers.
    if(labOrigin!==undefined&&labOrigin!==IMAGE_UNIFIED_ORIGIN&&(!/^https:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(labOrigin)||
      new URL(labOrigin).origin!==labOrigin))throw Error('invalid lab origin');
    this.#origin=labOrigin??origin;
    this.#sessions=sessions;this.#service=service;this.#shared=shared;
  }
  async handle(r:Request):Promise<Reply>{
    if(r.url.length>2048||!r.url.startsWith('/owner/image/')||/[\\#\r\n]/.test(r.url))return denied();
    let u:URL;try{u=new URL(r.url,this.#origin);}catch{return denied();}
    if(u.origin!==this.#origin||u.pathname!==r.url.split('?')[0])return denied();
    const cookieName=this.#shared?sharedCookie:legacyCookie;
    const t=sessionToken(r.cookie,cookieName);
    try{
      if(r.method==='GET'&&u.pathname==='/owner/image/execution-review'&&!r.body){
        const d=u.searchParams.get('draftId'),p=u.searchParams.get('planId');
        if(!id(d)||!id(p))return denied();
        if(exact(u.searchParams,['draftId','planId','utm_source'])&&u.searchParams.get('utm_source')==='chatgpt.com')
          return reply(303,'',{location:path(d,p)});
        if(!exact(u.searchParams,['draftId','planId']))return denied();
        if(!t||!this.#sessions.authenticated(t))return loginPage(d,p);
        const result=await this.#service.review(context,t,d,p);
        if(!this.#sessions.authenticated(t))return denied();
        return result;
      }
      if(r.method!=='POST'||u.search||r.origin!==this.#origin||
        !/^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/i.test(r.contentType??'')||
        typeof r.body!=='string'||Buffer.byteLength(r.body)>4096)return denied();
      const f=new URLSearchParams(r.body);
      const d=f.get('draftId'),p=f.get('planId');
      if(!id(d)||!id(p))return denied();
      if(u.pathname==='/owner/image/execution-login'&&exact(f,['draftId','planId','password'])){
        const s=await this.#sessions.login(f.get('password')??'');
        if(!s)return denied();
        return reply(303,'',{location:path(d,p),'set-cookie':cookieName+'='+s+cookieAttrs+'600'});
      }
      if(u.pathname==='/owner/image/authorize-execution'&&exact(f,['draftId','planId','hash','csrf','confirm'])){
        const h=f.get('hash'),csrf=f.get('csrf');
        if(!t||!this.#sessions.authenticated(t)||!hash(h)||!hash(csrf)||f.get('confirm')!=='publish')return denied();
        // The authority owns challenge consumption, rechecks bytes and records the grant.
        // Never consume the challenge in two different layers.
        const evidence=await this.#service.authorize(context,t,{draftId:d,planId:p,hash:h},csrf,'publish');
        if(evidence.state!=='authorized'||evidence.publicationPerformed!==false||
          evidence.draftId!==d||evidence.planId!==p||!Number.isSafeInteger(evidence.expiresAt))throw Error('unexpected review evidence');
        if(!this.#shared)this.#sessions.logout(t);
        return reply(200,page('Publicación autorizada','<p>La autorización de una única publicación está registrada. Regresa a ChatGPT para solicitar la ejecución antes de que caduque. Esta página no ha publicado nada.</p>'),
          this.#shared?{}:{'set-cookie':cookieName+'='+cookieAttrs+'0'});
      }
      return denied();
    }catch{return unavailable();}
  }
}
