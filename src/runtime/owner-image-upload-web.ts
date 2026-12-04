// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline browser upload handler. NOT mounted in production.
// Transport must enforce exact Host/TLS, singleton headers, bounded streaming body,
// timeouts and concurrency before allocating a body. Production ingestion must use
// a sandboxed decoder, quotas and coordinated asset retention.
import { createHash, randomUUID } from 'node:crypto';
import type { OwnerSessions } from './owner-session.ts';
import type { OfflineImageIngestion } from '../service/offline-image-ingestion.ts';
import { MAX_IMAGE_BYTES,parseImageDescriptor } from '../core/linkedin-image-plan.ts';
const origin='https://social.kairoseth.com',workspace='smm-owner-workspace',cookieName='__Host-smm-owner';
const route='/owner/image/upload',login='/owner/image/upload/login';
export const MAX_BROWSER_UPLOAD_BODY=MAX_IMAGE_BYTES+16384;
const TTL=3600000;
const hex=(s:string)=>/^[a-f0-9]{64}$/.test(s);
const id=(s:string)=>/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(s);
const escape=(s:string)=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const security={
  'content-type':'text/html; charset=utf-8','cache-control':'no-store','referrer-policy':'same-origin',
  'x-content-type-options':'nosniff','x-frame-options':'DENY',
  'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'permissions-policy':'camera=(), microphone=(), geolocation=()'
};
type Req={method:string;url:string;origin?:string;cookie?:string;contentType?:string;body?:Uint8Array};
const page=(title:string,body:string)=>'<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+title+'</title><style>body{font:1rem/1.6 system-ui,sans-serif;max-width:40rem;margin:2rem auto;padding:1rem;color:#14251e}label{display:block;margin:1rem 0}input,textarea,button{font:inherit;max-width:100%}textarea{width:100%;box-sizing:border-box}button{background:#145b3e;color:white;border:0;border-radius:.4rem;padding:.75rem}button:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid #1264a3;outline-offset:3px}code{overflow-wrap:anywhere}</style><main><h1>'+title+'</h1>'+body+'</main></html>';
const reply=(status:number,body:string,extra:Record<string,string>={})=>({status,headers:{...security,...extra},body});
const denied=()=>reply(403,page('Acceso denegado','<p>Abre de nuevo la página de carga e inicia sesión.</p>'));
const unavailable=()=>reply(409,page('Carga no disponible','<p>No se pudo confirmar la carga. No se ha publicado nada. Si necesitas repetirla, abre una nueva sesión de carga.</p>'));
function token(cookie?:string){
  if(!cookie||cookie.length>4096)return undefined;
  const values=cookie.split(';').map(s=>s.trim()).filter(s=>s.startsWith(cookieName+'='));
  if(values.length!==1)return undefined;
  const t=values[0].slice(cookieName.length+1);return hex(t)?t:undefined;
}
const binding=(nonce:string)=>({draftId:nonce,planId:nonce,hash:createHash('sha256').update('owner-image-upload-v1:'+nonce).digest('hex')});
export class OwnerImageUploadWeb{
  #sessions:OwnerSessions;
  #ingest:Pick<OfflineImageIngestion,'ingest'>;
  #now:()=>number;
  #busy=false;
  constructor(sessions:OwnerSessions,ingest:Pick<OfflineImageIngestion,'ingest'>,now=Date.now){this.#sessions=sessions;this.#ingest=ingest;this.#now=now;}
  async handle(r:Req){
    const t=token(r.cookie);
    try{
      if(r.method==='GET'&&!r.body?.byteLength){
        if(r.url===route+'?utm_source=chatgpt.com')return reply(303,'',{location:route});
        if(r.url!==route)return denied();
        if(!this.#sessions.authenticated(t))return reply(200,page('Acceso del propietario','<p>Utiliza tu clave exclusiva de aprobación, no la contraseña de LinkedIn.</p><form method="post" action="'+login+'"><label for="password">Clave de aprobación</label><input id="password" name="password" type="password" autocomplete="current-password" maxlength="64" required><button type="submit">Acceder</button></form>'));
        const nonce=randomUUID(),csrf=this.#sessions.issue(t,{...binding(nonce),expiresAt:this.#now()+300000});
        return reply(200,page('Cargar imagen privada','<p>JPEG o PNG estático, máximo 5 MiB. La imagen se normaliza antes de guardarla durante un máximo de una hora. No se publica en LinkedIn.</p><form method="post" enctype="multipart/form-data" action="'+route+'"><input type="hidden" name="nonce" value="'+nonce+'"><input type="hidden" name="csrf" value="'+csrf+'"><label for="image">Selecciona la imagen</label><input id="image" name="image" type="file" accept="image/jpeg,image/png" required><label for="altText">Descripción alternativa</label><textarea id="altText" name="altText" maxlength="1000" rows="3"></textarea><label><input type="checkbox" name="confirm" value="yes" required> Confirmo la carga privada y el procesamiento de esta imagen.</label><button type="submit">Guardar imagen privada</button></form>'));
      }
      if(r.method!=='POST'||r.origin!==origin||!(r.body instanceof Uint8Array)||!r.body.byteLength)return denied();
      if(r.url===login){
        if(r.body.byteLength>1024||!/^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/i.test(r.contentType??''))return denied();
        const f=new URLSearchParams(Buffer.from(r.body).toString('utf8'));
        if([...f.keys()].length!==1||f.getAll('password').length!==1)return denied();
        const s=await this.#sessions.login(f.get('password')??'');
        return s?reply(303,'',{location:route,'set-cookie':cookieName+'='+s+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=600'}):denied();
      }
      if(r.url!==route||!this.#sessions.authenticated(t)||r.body.byteLength>MAX_BROWSER_UPLOAD_BODY||
        !/^multipart\/form-data; boundary=[A-Za-z0-9'()+_,.\/:=?-]{1,70}$/.test(r.contentType??''))return denied();
      if(this.#busy)return unavailable();
      this.#busy=true;
      try{
        const f=await new Request(origin+route,{method:'POST',headers:{'content-type':r.contentType!},body:new Uint8Array(r.body)}).formData();
        const keys=['nonce','csrf','altText','confirm','image'];
        if([...f.keys()].length!==keys.length||keys.some(k=>f.getAll(k).length!==1))return denied();
        const nonce=f.get('nonce'),csrf=f.get('csrf'),alt=f.get('altText'),file=f.get('image');
        if(typeof nonce!=='string'||!id(nonce)||typeof csrf!=='string'||!hex(csrf)||typeof alt!=='string'||
          Array.from(alt).length>1000||/[\p{Cf}\p{Cs}\x00-\x08\x0b-\x1f\x7f-\x9f]/u.test(alt)||f.get('confirm')!=='yes'||
          !file||typeof file==='string'||file.size<1||file.size>MAX_IMAGE_BYTES||!['image/jpeg','image/png'].includes(file.type))return denied();
        if(!this.#sessions.consume(t,csrf,binding(nonce)))return denied();
        const bytes=new Uint8Array(await file.arrayBuffer());
        const a=await this.#ingest.ingest(workspace,bytes,alt,TTL);
        const image=parseImageDescriptor(a.image);
        if(a.workspaceId!==workspace||image.altText!==alt||!Number.isSafeInteger(a.expiresAt)||a.expiresAt<=this.#now())throw Error('invalid ingestion result');
        if(!this.#sessions.authenticated(t))return denied();
        this.#sessions.logout(t);
        return reply(200,page('Imagen privada guardada','<p>Copia este identificador y úsalo en ChatGPT para crear el borrador:</p><p><code>'+escape(image.assetId)+'</code></p><p>Caduca: '+escape(new Date(a.expiresAt).toISOString())+' (UTC).</p><p>No se ha publicado nada.</p>'),{'set-cookie':cookieName+'=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0'});
      }finally{this.#busy=false;}
    }catch{return unavailable();}
  }
}
