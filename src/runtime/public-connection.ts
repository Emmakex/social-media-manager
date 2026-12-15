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
import { createByteProbe } from '../service/chatgpt-byte-probe.ts';
import { createUnifiedImageComposition } from '../service/image-unified-composition.ts';
import { connectUnifiedImageMongo } from '../storage/image-unified-mongo.ts';
import { readIntegratedMediaConfig } from './integrated-media-config.ts';
import { selectUnifiedImageRoute } from './image-unified-routing.ts';
import { createGatewayMediaRuntime } from './media-runtime.ts';
import { retrieveChatGPTImage } from '../providers/chatgpt-image-download.ts';
import { createInstalledVideoReceiveService } from './video-receive-installed.ts';
import { createVideoIntakeExecutorCandidate } from '../service/video-intake-executor.ts';
import { requestInstalledVideoStatusCandidate } from './video-status-transport.ts';
import { readVideoReviewConfig } from './video-review-config.ts';
import { connectUnifiedVideoMongo } from '../storage/video-unified-mongo.ts';
import { createInstalledOwnerVideoReviewComposition } from '../service/owner-video-composition.ts';
import { isOwnerVideoRoute,dispatchOwnerVideoCandidate } from './owner-video-ingress-candidate.ts';
import { startOAuthHttpLab } from '../mcp/oauth-http-lab.ts';
import { LinkedInDraftService } from '../service/linkedin-drafts.ts';
import { connectDraftStorage,parseDraftDatabaseUri } from '../storage/linkedin-draft-storage.ts';
import { LinkedInApprovalService,parseExecutionGate } from '../service/linkedin-approval.ts';
import { connectReviewLedger,parseReviewDatabaseUri } from '../storage/linkedin-review-storage.ts';
import { connectExecutionLedger,parseExecutionDatabaseUri } from '../storage/linkedin-execution-storage.ts';
import { createLinkedInTextAdapter } from '../providers/linkedin-text.ts';
import { readOwnerEnrollment } from '../providers/linkedin-enrollment-reader.ts';
import { homedir } from 'node:os';
import { OwnerSessions,scopedOwnerSession,parseOwnerVerifier,verifyOwnerPassword } from './owner-session.ts';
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
export function parsePublicationConfig(v:unknown,now=Date.now()){
  if(!v||typeof v!=='object'||Array.isArray(v))throw Error('invalid publication configuration');
  const o=v as Record<string,unknown>;
  if(Object.keys(o).length!==4||o.mode!=='linkedin-publication'||o.publicationEnabled!==true)throw Error('publication must be explicitly enabled');
  const gate=parseExecutionGate(o.gate);
  if(gate.createdAfter>now)throw Error('activation timestamp is in the future');
  return Object.freeze({mongoUri:parseExecutionDatabaseUri(o.mongoUri),gate});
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
export async function startPublicConnection(dir:string,caPath:string,port=18081,mode:ConnectionMode='status',ownerReview=false,fileProbe=false,videoReferenceProbe=false,videoStatus=false,videoIntake=false,videoReview=false,videoUpload=false,videoPublication=false,videoReceive=false,videoCleanup=false){
  if(videoCleanup&&!videoReceive)throw Error('video cleanup requires routine mode');
  if(videoReceive&&!videoUpload)throw Error('delegated receive requires upload mode');
  if(videoPublication&&!videoUpload)throw Error('video publication requires explicit upload mode');
  if(videoUpload&&!videoReview)throw Error('video upload requires explicit review mode');
  if(videoReview&&(!videoIntake||!ownerReview||mode!=='multimedia'))throw Error('video review requires explicit multimedia intake and owner review');
  if(videoIntake&&!videoStatus)throw Error('video intake requires video status');
  if(videoStatus&&!videoReferenceProbe)throw Error('video status requires video reference mode');
  if(videoReferenceProbe&&mode!=='multimedia')throw Error('video reference probe requires multimedia');
  if(fileProbe&&(mode!=='status'||ownerReview))throw Error('file probe requires status-only mode');
  const integratedMedia=mode==='multimedia';
  const publishing=mode==='publication'||integratedMedia;
  const mediaOnly=mode==='media';
  // Retain already-issued media grants during a non-media rollback, status only.
  const compatibility=!mediaOnly&&!fileProbe&&!integratedMedia;
  const connectionOnly=mode==='status'||mediaOnly;
  if(ownerReview&&connectionOnly)throw Error('owner review requires draft mode');
  if(publishing&&!ownerReview)throw Error('publication requires owner review');
  if(mode!=='status'&&mode!=='drafts'&&mode!=='publication'&&mode!=='media'&&mode!=='multimedia')throw Error('invalid connection mode');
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
    resolveBinding:async(i,s)=>i===issuer&&s===cfg.subject?{actorId:cfg.actorId,workspaceId:cfg.workspaceId,enabled:true}:null,connectionOnly,draftOnly:!publishing,fileProbe,byteProbe:fileProbe,mediaOnly,retainedMediaCompatibility:compatibility,linkedInDraftOnly:mode==='drafts',linkedInPublication:publishing,integratedMedia,videoReferenceProbe,videoStatus,videoIntake,videoReview,videoUpload,videoPublication,videoReceive,videoCleanup});
  const forbidden=new Proxy({} as PublicationService,{get(){throw Error('publication service inaccessible');}});
  // Status and draft modes never load provider credentials.
  const draftConfig=!connectionOnly?await readDraftConnectionConfig(dir):undefined;
  const db=draftConfig?await connectDraftStorage(draftConfig.mongoUri):undefined;
  const resolveAccount=async()=>{
    if(!draftConfig)throw Error('no account binding');
    const current=await readDraftConnectionConfig(dir);
    if(current.mongoUri!==draftConfig.mongoUri||current.accountId!==draftConfig.accountId||
      current.accountExpiresAt!==draftConfig.accountExpiresAt)throw Error('draft configuration changed');
    return current.accountId;
  };
  const linkedInDrafts=db?new LinkedInDraftService({store:db.store,resolveAccount,ownerReview,publicationEnabled:publishing}):undefined;
  let reviewDb:Awaited<ReturnType<typeof connectReviewLedger>>|undefined;
  let web:OwnerWeb|undefined;
  let ownerSessions:OwnerSessions|undefined;
  let execution:LinkedInApprovalService|undefined;
  try{
    if(ownerReview){
      if(!db)throw Error('draft storage required');
      const config=parseOwnerReviewConfig(await privateJson(join(dir,'owner-review.json')));
      const publication=publishing?parsePublicationConfig(await privateJson(join(dir,'publication.json'))):undefined;
      const vault=join(homedir(),'.smm-linkedin-personal');
      if(publication){
        const enrolled=await readOwnerEnrollment(vault);
        if(enrolled.accountId!==draftConfig?.accountId||enrolled.expiresAt!==draftConfig?.accountExpiresAt)throw Error('provider binding mismatch');
      }
      reviewDb=publication?await connectExecutionLedger(config.mongoUri,publication.mongoUri):await connectReviewLedger(config.mongoUri);
      const adapter=publication?createLinkedInTextAdapter(vault):undefined;
      const assertEnabled=async()=>{
        if(!publication||!adapter)throw Error('provider submission disabled');
        const current=parsePublicationConfig(await privateJson(join(dir,'publication.json')));
        if(current.mongoUri!==publication.mongoUri||current.gate.epoch!==publication.gate.epoch||current.gate.createdAfter!==publication.gate.createdAfter)throw Error('publication configuration changed');
        await resolveAccount();
        return adapter;
      };
      const service=new LinkedInApprovalService({drafts:db.store,ledger:reviewDb.ledger,resolveAccount:async()=>{if(publication)await assertEnabled();return resolveAccount();},
        execution:publication?.gate,submit:async(snapshot)=>(await assertEnabled()).submit(snapshot)});
      if(publication)execution=service;
      ownerSessions=new OwnerSessions(p=>verifyOwnerPassword(config.verifier,p));
      web=new OwnerWeb(integratedMedia?scopedOwnerSession(ownerSessions,'text-approval'):ownerSessions,service,integratedMedia);
    }
  }catch(e){try{await reviewDb?.close();}finally{await db?.close();}throw e;}
  const byteProbe=fileProbe?createByteProbe(()=>privateJson(join(dir,'file-probe-download.json'))):undefined;
  const mediaRuntime=mediaOnly?await createGatewayMediaRuntime(dir,retrieveChatGPTImage):undefined;
  let imageDb:Awaited<ReturnType<typeof connectUnifiedImageMongo>>|undefined;
  let imageModule:Awaited<ReturnType<typeof createUnifiedImageComposition>>|undefined;
  let videoDb:Awaited<ReturnType<typeof connectUnifiedVideoMongo>>|undefined;
  let videoModule:ReturnType<typeof createInstalledOwnerVideoReviewComposition>|undefined;
  let receive:ReturnType<typeof createInstalledVideoReceiveService>|undefined;
  const closeModule=async()=>{try{try{await videoModule?.close();}finally{await videoDb?.close();}}finally{try{await imageModule?.close();}finally{await imageDb?.close();}}};
  let inner:Awaited<ReturnType<typeof startOAuthHttpLab>>;
  try{
    if(integratedMedia){
      const directory=join(homedir(),'.smm-multimedia'),m=await readIntegratedMediaConfig(directory);
      if(!ownerSessions)throw Error('shared owner session required');
      imageDb=await connectUnifiedImageMongo(m.database);
      imageModule=await createUnifiedImageComposition({...imageDb,directory,vault:join(homedir(),'.smm-linkedin-personal'),
        reviewSessions:scopedOwnerSession(ownerSessions,'image-review'),
        executionSessions:scopedOwnerSession(ownerSessions,'image-execution'),sharedOwnerSession:true,metadataUrl:policy.metadataUrl});
    }
    if(videoReview){
      if(!ownerSessions)throw Error('shared owner session required');
      const config=await readVideoReviewConfig(join(homedir(),'.smm-video-review'));
      videoDb=await connectUnifiedVideoMongo(config.database);
      const readGate=async()=>{
        const raw=await privateJson(join(dir,'video-publication.json')) as Record<string,unknown>;
        if(!raw||Object.keys(raw).length!==3||raw.mode!=='video-publication'||typeof raw.epoch!=='string'||!/^[a-f0-9]{64}$/.test(raw.epoch)||
          typeof raw.createdAfter!=='number'||!Number.isSafeInteger(raw.createdAfter)||raw.createdAfter<1||raw.createdAfter>Date.now())throw Error('video publication disabled');
        return Object.freeze({epoch:raw.epoch,createdAfter:raw.createdAfter});
      };
      const gate=videoPublication?await readGate():undefined;
      const publicationGate=gate?async()=>{const current=await readGate();if(JSON.stringify(current)!==JSON.stringify(gate))throw Error('video publication gate changed');return current;}:undefined;
      receive=videoReceive?createInstalledVideoReceiveService(dir,scopedOwnerSession(ownerSessions,'video-receive')):undefined;
      videoModule=createInstalledOwnerVideoReviewComposition({...videoDb,sessions:ownerSessions,resolveAccount,uploadEnabled:videoUpload,publicationGate,receive,cleanupRoot:videoCleanup?dir:undefined});
    }
    inner=await startOAuthHttpLab(forbidden,policy,{connectionOnly,draftOnly:!publishing,fileProbe,byteProbe,linkedInDrafts,linkedInExecution:execution,mediaIngestion:mediaRuntime,integratedMedia:imageModule,videoReferenceProbe,videoStatus:videoStatus?requestInstalledVideoStatusCandidate:undefined,videoIntake:receive?.receive??(videoIntake?createVideoIntakeExecutorCandidate(dir):undefined),videoReceive:receive,videoCleanup:videoModule?.cleanupTools,videoDraft:videoModule?.createDraft,videoUpload:videoModule?.uploadTools,videoPublication:videoModule?.publicationTools});
  }catch(e){try{await closeModule();}finally{try{await mediaRuntime?.close();}finally{try{await reviewDb?.close();}finally{await db?.close();}}}throw e;}
  let active=0;
  const server=createServer({requestTimeout:10000,maxHeaderSize:16384},(req,res)=>{
    if(active>=24){reply(res,503,'busy');return;}
    active++;res.once('close',()=>active--);
    void (async()=>{
      if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==publicHost){reply(res,403,'forbidden');return;}
      if(web&&isOwnerRoute(req.method??'',req.url??'')){await dispatchOwner(req,res,web);return;}
      if(imageModule&&selectUnifiedImageRoute(req.method??'',req.url??'')==='owner'){await dispatchOwner(req,res,{handle:imageModule.ownerWeb});return;}
      if(videoModule&&isOwnerVideoRoute(req.method??'',req.url??'')){
        await dispatchOwnerVideoCandidate(req,res,videoModule);return;
      }
      const route=selectRoute(req.method??'',req.url??'',callback,mode,fileProbe,compatibility);
      if(!route){
        // Fixed diagnostic label only; never log URL, state, callback or token.
        if(req.method==='GET'&&req.url?.split('?')[0]==='/realms/smm/protocol/openid-connect/auth'){reply(res,400,'invalid_oauth_request_or_scope');return;}
        reply(res,404,'not_found');return;
      }
      if(route.target==='metadata'){
        res.writeHead(200,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify(authorizationMetadata(mode,fileProbe,compatibility)));return;
      }
      if(Number(req.headers['content-length']??0)>maxBody){reply(res,413,'body_limit');return;}
      const data=await body(req);
      if(req.method!=='POST'&&data.length){reply(res,400,'invalid_request');return;}
      if(route.kind){
        if(!/^application\/x-www-form-urlencoded(?:\s*;|$)/i.test(req.headers['content-type']??'')){reply(res,415,'invalid_request');return;}
        if(route.kind!=='login'&&!validOAuthForm(route.kind,data.toString('utf8'),callback,req.headers.authorization,mode,fileProbe,compatibility)){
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
      r.setTimeout(mcp&&integratedMedia?120000:mcp&&(publishing||fileProbe||mediaOnly)?60000:15000,()=>r.destroy(Error('timeout')));
      r.on('error',()=>{if(!res.headersSent&&!res.destroyed)reply(res,502,'upstream_unavailable');else res.destroy();});
      res.once('close',()=>r.destroy());r.end(data);
    })().catch(()=>{if(!res.headersSent&&!res.destroyed)reply(res,400,'invalid_request');else res.destroy();});
  });
  server.headersTimeout=5000;
  try{await new Promise<void>((ok,fail)=>{server.once('error',fail);server.listen(port,'127.0.0.1',()=>{server.off('error',fail);ok();});});}
  catch(e){const stopping=mediaRuntime?.close();try{await inner.close();}finally{try{await closeModule();}finally{try{await stopping;}finally{try{await reviewDb?.close();}finally{await db?.close();}}}}throw e;}
  const addr=server.address();if(!addr||typeof addr==='string')throw Error('bind failed');
  return {port:addr.port,close:async()=>{const closing=new Promise<void>((ok,fail)=>server.close(e=>e?fail(e):ok()));server.closeAllConnections();const stopping=mediaRuntime?.close();try{await closing;}finally{try{await inner.close();}finally{try{await closeModule();}finally{try{await stopping;}finally{try{await reviewDb?.close();}finally{await db?.close();}}}}}}};
}
async function main(){
  if(process.getuid?.()===0||!(process.argv.length===4||(process.argv.length===5&&['--drafts','--owner-review','--publication','--multimedia','--multimedia-video-reference','--multimedia-video-status','--multimedia-video-intake','--multimedia-video-review','--multimedia-video-upload','--multimedia-video-publication','--multimedia-video-routine','--multimedia-video-routine-publication','--multimedia-video-routine-cleanup','--multimedia-video-complete','--file-probe','--media-ingestion'].includes(process.argv[4]))))throw Error('run as unprivileged operator with private directory and CA');
  const videoCleanup=['--multimedia-video-routine-cleanup','--multimedia-video-complete'].includes(process.argv[4]);
  const videoReceive=['--multimedia-video-routine','--multimedia-video-routine-publication'].includes(process.argv[4])||videoCleanup;
  const videoPublication=['--multimedia-video-publication','--multimedia-video-routine-publication','--multimedia-video-complete'].includes(process.argv[4]);
  const videoUpload=process.argv[4]==='--multimedia-video-upload'||videoPublication||videoReceive;
  const videoReview=process.argv[4]==='--multimedia-video-review'||videoUpload;
  const videoIntake=process.argv[4]==='--multimedia-video-intake'||videoReview;
  const videoStatus=process.argv[4]==='--multimedia-video-status'||videoIntake;
  const videoReferenceProbe=process.argv[4]==='--multimedia-video-reference'||videoStatus;
  const integrated=process.argv[4]==='--multimedia'||videoReferenceProbe;
  const publishing=process.argv[4]==='--publication'||integrated;
  const ownerReview=process.argv[4]==='--owner-review'||publishing;
  const mode=integrated?'multimedia':publishing?'publication':process.argv[4]==='--media-ingestion'?'media':process.argv[4]==='--drafts'||ownerReview?'drafts':'status';
  const app=await startPublicConnection(process.argv[2],process.argv[3],18081,mode,ownerReview,process.argv[4]==='--file-probe',videoReferenceProbe,videoStatus,videoIntake,videoReview,videoUpload,videoPublication,videoReceive,videoCleanup);
  console.log('PUBLIC_CONNECTION_LOOPBACK_READY: 127.0.0.1:'+app.port+'; mode='+mode+'; file probe='+(process.argv[4]==='--file-probe')+'; owner review='+ownerReview+'; publication '+(publishing?'enabled':'disabled'));
  let closing=false;const stop=()=>{if(closing)return;closing=true;void app.close().catch(()=>{process.exitCode=1;});};
  process.on('SIGTERM',stop);process.on('SIGINT',stop);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)main().catch(()=>{console.error('PUBLIC_CONNECTION_START_FAILED');process.exitCode=1;});
