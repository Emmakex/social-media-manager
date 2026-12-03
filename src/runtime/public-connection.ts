// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Public ingress binds loopback. Status-only by default; optional ephemeral draft mode. No provider submission.
import { open,lstat,readFile,realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { createServer,request as httpRequest,type IncomingHttpHeaders,type IncomingMessage,type ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { join,resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createIntrospector } from '../auth/introspection.ts';
import { McpResourcePolicy } from '../auth/mcp-resource.ts';
import { startOAuthHttpLab } from '../mcp/oauth-http-lab.ts';
import { LinkedInDraftService } from '../service/linkedin-drafts.ts';
import { connectDraftStorage,parseDraftDatabaseUri } from '../storage/linkedin-draft-storage.ts';
import { LinkedInApprovalService } from '../service/linkedin-approval.ts';
import { connectReviewLedger,parseReviewDatabaseUri } from '../storage/linkedin-review-storage.ts';
import { OwnerSessions,parseOwnerVerifier,verifyOwnerPassword } from './owner-session.ts';
import { OwnerWeb } from './owner-web.ts';
import { dispatchOwner,isOwnerRoute,stripOwnerCookie } from './owner-ingress.ts';
import type { PublicationService } from '../service/publication-service.ts';
import { origin,issuer,resource,clientId,validCallback,selectRoute,validOAuthForm,authorizationMetadata,introspectionPath,type ConnectionMode } from './connection-routing.ts';
type Config={resource:string;issuer:string;clientId:string;clientSecret:string;subject:string;actorId:string;workspaceId:string};
const fields=['resource','issuer','clientId','clientSecret','subject','actorId','workspaceId'];
export function parseResourceConfig(v:unknown):Config{
  if(!v||typeof v!=='object'||Array.isArray(v))throw Error('invalid resource configuration');
  const c=v as Config;
  if(Object.keys(c).length!==fields.length||fields.some(k=>!Object.hasOwn(c,k))||
    c.resource!==resource||c.issuer!==issuer||c.clientId!==resource||
    typeof c.clientSecret!=='string'||!/^[a-f0-9]{64}$/.test(c.clientSecret)||
    typeof c.subject!=='string'||!/^[a-f0-9-]{36}$/.test(c.subject)||
    c.actorId!=='smm-owner'||c.workspaceId!=='smm-owner-workspace')throw Error('invalid resource binding');
  return Object.freeze({...c});
}
async function privateJson(path:string):Promise<unknown>{
  const f=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const s=await f.stat();
    if(!s.isFile()||s.uid!==process.getuid?.()||(s.mode&0o077)!==0||s.size>16384)throw Error('unsafe configuration');
    const b=Buffer.alloc(16385);const {bytesRead}=await f.read(b,0,b.length,0);
    if(bytesRead>16384)throw Error('configuration limit');
    return JSON.parse(b.subarray(0,bytesRead).toString('utf8'));
  }finally{await f.close();}
}
export async function readConnectionConfig(dir:string){
  const s=await lstat(dir);
  if(!s.isDirectory()||s.uid!==process.getuid?.()||(s.mode&0o077)!==0||await realpath(dir)!==resolve(dir))throw Error('unsafe config directory');
  const cfg=parseResourceConfig(await privateJson(join(dir,'resource.json')));
  const plan=await privateJson(join(dir,'plan.json')) as Record<string,unknown>;
  if(plan.resource!==resource||plan.issuer!==issuer||plan.clientId!==clientId||plan.scope!=='social:read'||
    plan.publicationEnabled!==false||typeof plan.redirectUri!=='string'||!validCallback(plan.redirectUri))throw Error('invalid connection plan');
  return {cfg,callback:plan.redirectUri};
}
export function parseDraftConnectionConfig(v:unknown,now=Date.now()){
  if(!v||typeof v!=='object'||Array.isArray(v))throw Error('invalid draft configuration');
  const o=v as Record<string,unknown>;
  if(Object.keys(o).length!==5||o.mode!=='drafts'||o.publicationEnabled!==false||
     typeof o.accountId!=='string'||!/^linkedin-personal:[a-f0-9]{64}$/.test(o.accountId)||
     typeof o.accountExpiresAt!=='number'||!Number.isSafeInteger(o.accountExpiresAt)||o.accountExpiresAt<=Math.floor(now/1000)+60)
    throw Error('invalid or expired draft binding');
  return Object.freeze({mongoUri:parseDraftDatabaseUri(o.mongoUri),accountId:o.accountId,accountExpiresAt:o.accountExpiresAt});
}
async function readDraftConnectionConfig(dir:string){
  return parseDraftConnectionConfig(await privateJson(join(dir,'drafts.json')));
}
export function parseOwnerReviewConfig(v:unknown){
  if(!v||typeof v!=='object'||Array.isArray(v))throw Error('invalid owner review configuration');
  const o=v as Record<string,unknown>;
  if(Object.keys(o).length!==4||o.mode!=='owner-review'||o.publicationEnabled!==false)throw Error('invalid owner review configuration');
  return Object.freeze({mongoUri:parseReviewDatabaseUri(o.mongoUri),verifier:parseOwnerVerifier(o.verifier)});
}
const publicHost=new URL(origin).host;
const upstreamHost='localhost:18443';
const maxBody=65536;
const acceptedHeaders=['accept','accept-language','authorization','content-type','cookie','origin','referer','user-agent','mcp-protocol-version','mcp-session-id','last-event-id'];
function reply(res:ServerResponse,status:number,error:string){
  res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify({error}));
}
function copyHeaders(h:IncomingHttpHeaders,names:string[]){
  const out:IncomingHttpHeaders={};for(const k of names)if(h[k]!==undefined)out[k]=h[k];return out;
}
async function body(req:IncomingMessage){
  const chunks:Buffer[]=[];let size=0;
  for await(const part of req){const b=Buffer.from(part);size+=b.length;if(size>maxBody)throw Error('body limit');chunks.push(b);}
  return Buffer.concat(chunks);
}
export async function startPublicConnection(dir:string,caPath:string,port=18081,mode:ConnectionMode='status',ownerReview=false){
  if(ownerReview&&mode!=='drafts')throw Error('owner review requires draft mode');
  if(mode!=='status'&&mode!=='drafts')throw Error('invalid connection mode');
  if(!Number.isInteger(port)||port<0||port>65535)throw Error('invalid port');
  const {cfg,callback}=await readConnectionConfig(dir);
  const ca=await readFile(caPath);const cert=new X509Certificate(ca);
  if(!cert.checkHost('localhost')||Date.parse(cert.validFrom)>Date.now()||Date.parse(cert.validTo)<Date.now()+600000)
    throw Error('private issuer certificate invalid or expiring');
  const tls={hostname:'127.0.0.1',port:18445,servername:'localhost',ca,rejectUnauthorized:true} as const;
  const introspect=createIntrospector({endpoint:origin+introspectionPath,clientId:cfg.clientId,clientSecret:cfg.clientSecret},async(_input,init)=>{
    return await new Promise<Response>((ok,fail)=>{
      const headers=Object.fromEntries(new Headers(init?.headers).entries());
      headers.host=upstreamHost;const data=String(init?.body??'');headers['content-length']=String(Buffer.byteLength(data));
      const r=httpsRequest({...tls,method:'POST',path:introspectionPath,headers,signal:init?.signal??undefined},up=>{
        const parts:Buffer[]=[];let size=0;
        up.on('data',part=>{const b=Buffer.from(part);size+=b.length;if(size>32768){up.destroy(Error('response limit'));return;}parts.push(b);});
        up.on('error',fail);
        up.on('end',()=>{try{ok(new Response(new Uint8Array(Buffer.concat(parts)),{status:up.statusCode??502,headers:{'content-type':String(up.headers['content-type']??'')}}));}catch(e){fail(e);}});
      });
      r.setTimeout(3000,()=>r.destroy(Error('timeout')));r.on('error',fail);r.end(data);
    });
  });
  const policy=new McpResourcePolicy({resource,issuer},{introspect,
    resolveBinding:async(i,s)=>i===issuer&&s===cfg.subject?{actorId:cfg.actorId,workspaceId:cfg.workspaceId,enabled:true}:null,connectionOnly:mode==='status',draftOnly:true,linkedInDraftOnly:mode==='drafts'});
  const forbidden=new Proxy({} as PublicationService,{get(){throw Error('publication service inaccessible');}});
  // No LinkedIn credentials or transport in this runtime. Owner-local provisioning records only the account binding and expiry.
  const draftConfig=mode==='drafts'?await readDraftConnectionConfig(dir):undefined;
  const db=draftConfig?await connectDraftStorage(draftConfig.mongoUri):undefined;
  const resolveAccount=async()=>{
    if(!draftConfig)throw Error('no account binding');
    const current=await readDraftConnectionConfig(dir);
    if(current.mongoUri!==draftConfig.mongoUri||current.accountId!==draftConfig.accountId||
      current.accountExpiresAt!==draftConfig.accountExpiresAt)throw Error('draft configuration changed');
    return current.accountId;
  };
  const linkedInDrafts=db?new LinkedInDraftService({store:db.store,resolveAccount,ownerReview}):undefined;
  let reviewDb:Awaited<ReturnType<typeof connectReviewLedger>>|undefined;
  let web:OwnerWeb|undefined;
  try{
    if(ownerReview){
      if(!db)throw Error('draft storage required');
      const config=parseOwnerReviewConfig(await privateJson(join(dir,'owner-review.json')));
      reviewDb=await connectReviewLedger(config.mongoUri);
      const service=new LinkedInApprovalService({drafts:db.store,ledger:reviewDb.ledger,resolveAccount,submit:async()=>{throw Error('provider submission disabled');}});
      web=new OwnerWeb(new OwnerSessions(p=>verifyOwnerPassword(config.verifier,p)),service);
    }
  }catch(e){try{await reviewDb?.close();}finally{await db?.close();}throw e;}
  let inner:Awaited<ReturnType<typeof startOAuthHttpLab>>;
  try{inner=await startOAuthHttpLab(forbidden,policy,{connectionOnly:mode==='status',draftOnly:true,linkedInDrafts});}
  catch(e){try{await reviewDb?.close();}finally{await db?.close();}throw e;}
  let active=0;
  const server=createServer({requestTimeout:10000,maxHeaderSize:16384},(req,res)=>{
    if(active>=24){reply(res,503,'busy');return;}
    active++;res.once('close',()=>active--);
    void (async()=>{
      if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==publicHost){reply(res,403,'forbidden');return;}
      if(web&&isOwnerRoute(req.method??'',req.url??'')){await dispatchOwner(req,res,web);return;}
      const route=selectRoute(req.method??'',req.url??'',callback,mode);
      if(!route){reply(res,404,'not_found');return;}
      if(route.target==='metadata'){
        res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(authorizationMetadata(mode)));return;
      }
      if(Number(req.headers['content-length']??0)>maxBody){reply(res,413,'body_limit');return;}
      const data=await body(req);
      if(req.method!=='POST'&&data.length){reply(res,400,'invalid_request');return;}
      if(route.kind){
        if(!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(req.headers['content-type']??'')){reply(res,415,'invalid_request');return;}
        if(route.kind!=='login'&&!validOAuthForm(route.kind,data.toString('utf8'),callback,req.headers.authorization,mode)){
          reply(res,400,'invalid_request');return;
        }
      }
      const mcp=route.target==='mcp';
      const headers=copyHeaders(req.headers,acceptedHeaders.filter(h=>!mcp||!['cookie','referer'].includes(h)));
      // Never forward the independent owner browser session to the issuer or MCP.
      const cookie=stripOwnerCookie(typeof headers.cookie==='string'?headers.cookie:undefined);
      if(cookie)headers.cookie=cookie;else delete headers.cookie;
      headers.host=mcp?inner.url.host:upstreamHost;
      if(data.length||req.method==='POST')headers['content-length']=String(data.length);
      const opts={method:req.method,path:route.path,headers};
      const response=(up:IncomingMessage)=>{
        const h=copyHeaders(up.headers,['content-type','content-length','content-encoding','cache-control','location','set-cookie','www-authenticate','allow','content-security-policy','x-frame-options','x-content-type-options','referrer-policy','mcp-session-id','mcp-protocol-version','expires','etag','last-modified']);
        if(!route.path.startsWith('/resources/'))h['cache-control']='no-store';
        res.writeHead(up.statusCode??502,h);let size=0;
        up.on('data',chunk=>{size+=chunk.length;if(size>4*1024*1024){up.destroy();res.destroy();}});
        up.on('error',()=>res.destroy());up.pipe(res);
      };
      const r=mcp?httpRequest({hostname:'127.0.0.1',port:Number(inner.url.port),...opts},response):httpsRequest({...tls,...opts},response);
      r.setTimeout(15000,()=>r.destroy(Error('timeout')));
      r.on('error',()=>{if(!res.headersSent&&!res.destroyed)reply(res,502,'upstream_unavailable');else res.destroy();});
      res.once('close',()=>r.destroy());r.end(data);
    })().catch(()=>{if(!res.headersSent&&!res.destroyed)reply(res,400,'invalid_request');else res.destroy();});
  });
  server.headersTimeout=5000;
  try{await new Promise<void>((ok,fail)=>{server.once('error',fail);server.listen(port,'127.0.0.1',()=>{server.off('error',fail);ok();});});}
  catch(e){try{await inner.close();}finally{try{await reviewDb?.close();}finally{await db?.close();}}throw e;}
  const addr=server.address();if(!addr||typeof addr==='string')throw Error('bind failed');
  return {port:addr.port,close:async()=>{const closing=new Promise<void>((ok,fail)=>server.close(e=>e?fail(e):ok()));server.closeAllConnections();try{await closing;}finally{try{await inner.close();}finally{try{await reviewDb?.close();}finally{await db?.close();}}}}};
}
async function main(){
  if(process.getuid?.()===0||!(process.argv.length===4||(process.argv.length===5&&['--drafts','--owner-review'].includes(process.argv[4]))))throw Error('run as unprivileged operator with private directory and CA');
  const ownerReview=process.argv[4]==='--owner-review';
  const mode=process.argv[4]==='--drafts'||ownerReview?'drafts':'status';
  const app=await startPublicConnection(process.argv[2],process.argv[3],18081,mode,ownerReview);
  console.log('PUBLIC_CONNECTION_LOOPBACK_READY: 127.0.0.1:'+app.port+'; mode='+mode+'; owner review='+ownerReview+'; publication disabled');
  let closing=false;const stop=()=>{if(closing)return;closing=true;void app.close().catch(()=>{process.exitCode=1;});};
  process.on('SIGTERM',stop);process.on('SIGINT',stop);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error('PUBLIC_CONNECTION_START_FAILED');process.exitCode=1;});
