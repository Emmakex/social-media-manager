// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Protected resource integration lab: IPv4 loopback only; no real provider or deployment.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { buildMockMcpServer } from './http-lab.ts';
import { buildLinkedInDraftServer } from './linkedin-draft-tools.ts';
import type { LinkedInDraftService } from '../service/linkedin-drafts.ts';
import type { LinkedInApprovalService } from '../service/linkedin-approval.ts';
import type { ByteProbe } from '../service/chatgpt-byte-probe.ts';
import { registerVideoStatusTool,type VideoStatusReader } from './video-status-tool.ts';
import { registerVideoCleanupTools } from './video-cleanup-tools.ts';
import type { VideoCleanupService } from '../service/video-cleanup-service.ts';
import { registerVideoReceiveTool } from './video-receive-tool.ts';
import type { VideoReceiveService } from '../service/video-receive-service.ts';
import { registerVideoIntakeTool } from './video-intake-tool.ts';
import { registerVideoDraftTool } from './video-draft-tool.ts';
import { registerVideoPublicationTools } from './video-publication-tools.ts';
import type { VideoPublication } from '../service/video-publication.ts';
import { registerVideoUploadTools,type VideoUploadTools } from './video-upload-tools.ts';
import type { VideoDraftExecutor } from '../service/video-draft-candidate.ts';
import type { VideoIntakeExecutor } from '../service/video-intake-executor.ts';
import { registerVideoReferenceProbe } from './video-reference-probe.ts';
import { registerChatGPTFileProbe } from './chatgpt-file-probe.ts';
import { registerMediaIngestionTool } from './media-ingestion-tool.ts';
import { MEDIA_SCOPE,MEDIA_TOOL } from '../auth/media-scope.ts';
import { bindMediaRequest } from '../service/media-request-boundary.ts';
import type { createMediaPipeline } from '../service/media-pipeline.ts';
import { buildConnectionStatusServer } from './connection-status.ts';
import { McpResourcePolicy } from '../auth/mcp-resource.ts';
import type { createUnifiedImageComposition } from '../service/image-unified-composition.ts';
import type { PublicationService } from '../service/publication-service.ts';

function send(res:ServerResponse,status:number,value:unknown){
  res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});
  res.end(JSON.stringify(value));
}
function object(v:unknown):v is Record<string,unknown>{return !!v&&typeof v==='object'&&!Array.isArray(v);}
async function parse(req:IncomingMessage){
  const chunks:Buffer[]=[];let size=0;
  for await(const part of req){
    const chunk=Buffer.isBuffer(part)?part:Buffer.from(part);
    size+=chunk.length;
    if(size>65536)throw Error('body limit');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}
const permitted=new Set(['initialize','notifications/initialized','ping','tools/list','tools/call']);
export async function startOAuthHttpLab(service:PublicationService,policy:McpResourcePolicy,options:Readonly<{port?:number;draftOnly?:boolean;connectionOnly?:boolean;fileProbe?:boolean;videoReferenceProbe?:boolean;videoStatus?:VideoStatusReader;videoIntake?:VideoIntakeExecutor;videoDraft?:VideoDraftExecutor;videoUpload?:VideoUploadTools;videoPublication?:VideoPublication;videoReceive?:Pick<VideoReceiveService,'prepare'|'prepareAttachment'>;videoCleanup?:VideoCleanupService;byteProbe?:ByteProbe;linkedInDrafts?:LinkedInDraftService;linkedInExecution?:LinkedInApprovalService;mediaIngestion?:Pick<Awaited<ReturnType<typeof createMediaPipeline>>,'ingest'>;integratedMedia?:Pick<Awaited<ReturnType<typeof createUnifiedImageComposition>>,'register'>}>={}){
  const port=options.port??0;
  if(!Number.isInteger(port)||port<0||port>65535)throw Error('invalid port');
  const draftOnly=options.draftOnly===true;
  const connectionOnly=options.connectionOnly===true;
  const fileProbe=options.fileProbe===true;
  if(Boolean(options.videoCleanup)!==policy.videoCleanup||(options.videoCleanup&&!options.videoReceive))throw Error('video cleanup mode mismatch');
  if(Boolean(options.videoReceive)!==policy.videoReceive||(options.videoReceive&&!options.videoUpload))throw Error('delegated receive mode mismatch');
  if(Boolean(options.videoPublication)!==policy.videoPublication||(options.videoPublication&&!options.videoUpload))throw Error('video publication mode mismatch');
  if(Boolean(options.videoUpload)!==policy.videoUpload||(options.videoUpload&&!options.videoDraft))throw Error('video upload mode mismatch');
  if(Boolean(options.videoDraft)!==policy.videoReview||(options.videoDraft&&!options.videoIntake))throw Error('video review mode mismatch');
  if(Boolean(options.videoIntake)!==policy.videoIntake||(options.videoIntake&&!options.videoStatus))throw Error('video intake mode mismatch');
  if(Boolean(options.videoStatus)!==policy.videoStatus||(options.videoStatus&&!options.videoReferenceProbe))throw Error('video status mode mismatch');
  if(Boolean(options.videoReferenceProbe)!==policy.videoReferenceProbe||(options.videoReferenceProbe&&!options.integratedMedia))throw Error('video reference probe mode mismatch');
  if(Boolean(options.integratedMedia)!==policy.integratedMedia||(options.integratedMedia&&(!options.linkedInExecution||options.mediaIngestion||fileProbe)))throw Error('integrated multimedia mode mismatch');
  if(Boolean(options.mediaIngestion)!==policy.mediaOnly||(options.mediaIngestion&&(!connectionOnly||!draftOnly||fileProbe||options.byteProbe||options.linkedInDrafts||options.linkedInExecution)))throw Error('media mode mismatch');
  if(Boolean(options.byteProbe)!==policy.byteProbe||(options.byteProbe&&!fileProbe))throw Error('byte probe mode mismatch');
  if(fileProbe!==policy.fileProbe||(fileProbe&&(!connectionOnly||!draftOnly||options.linkedInDrafts||options.linkedInExecution)))throw Error('file probe mode mismatch');
  if(Boolean(options.linkedInExecution)!==policy.linkedInPublication||
    (options.linkedInExecution&&(!options.linkedInDrafts||!options.linkedInExecution.executionEnabled||draftOnly||connectionOnly||policy.linkedInDraftOnly)))throw Error('LinkedIn execution mode mismatch');
  if(Boolean(options.linkedInDrafts)!==(policy.linkedInDraftOnly||policy.linkedInPublication)||
    (policy.linkedInDraftOnly&&(!draftOnly||connectionOnly)))throw Error('LinkedIn draft mode mismatch');
  let host='';
  const metadataPath=new URL(policy.metadataUrl).pathname;
  const server=createServer({requestTimeout:10000},(req,res)=>{
    void (async()=>{
      if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==host||req.headers.origin!==undefined){
        send(res,403,{error:'Forbidden'});return;
      }
      if(req.method==='GET'&&req.url===metadataPath){send(res,200,policy.metadata());return;}
      if(req.url!=='/mcp'){send(res,404,{error:'Not found'});return;}
      const deny=(r:{status:401|403;challenge:string})=>{
        res.setHeader('www-authenticate',r.challenge);
        send(res,r.status,{error:r.status===401?'Unauthorized':'Forbidden'});
      };
      if(!req.headers.authorization){
        const result=await policy.authorize(undefined);
        if(!result.ok)deny(result);else send(res,401,{error:'Unauthorized'});
        return;
      }
      if(req.method!=='POST'){res.setHeader('allow','POST');send(res,405,{error:'Method not allowed'});return;}
      if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??'')){send(res,415,{error:'JSON required'});return;}
      if(Number(req.headers['content-length']??0)>65536){send(res,413,{error:'Payload too large'});return;}
      let msg:unknown;
      try{msg=await parse(req);}catch{if(!res.destroyed)send(res,400,{error:'Invalid JSON or body limit'});return;}
      // Reject batches and unsupported methods before any SDK dispatch.
      if(!object(msg)||msg.jsonrpc!=='2.0'||typeof msg.method!=='string'||!permitted.has(msg.method)){
        send(res,400,{error:'Unsupported request'});return;
      }
      let tool:string|undefined;
      if(msg.method==='tools/call'){
        if(!object(msg.params)||typeof msg.params.name!=='string'){send(res,400,{error:'Invalid tool call'});return;}
        tool=msg.params.name;
        if(connectionOnly&&tool!=='social_get_status'&&!(options.mediaIngestion&&tool===MEDIA_TOOL)&&!(fileProbe&&tool==='social_check_image_reference')&&!(options.byteProbe&&tool==='social_check_image_bytes')){send(res,403,{error:'Read-only connection check'});return;}
        if(draftOnly&&tool==='social_apply_publish'){send(res,403,{error:'Publication disabled'});return;}
      }
      const result=await policy.authorize(req.headers.authorization,options.mediaIngestion&&tool===MEDIA_TOOL?undefined:tool);
      if(!result.ok){deny(result);return;}
      const mcp=result.compatibilityOnly?buildConnectionStatusServer():options.linkedInDrafts?buildLinkedInDraftServer(options.linkedInDrafts,result.context,options.linkedInExecution):connectionOnly?buildConnectionStatusServer(Boolean(options.mediaIngestion)):buildMockMcpServer(service,result.context,!draftOnly);
      if(options.integratedMedia){
        const header=req.headers.authorization;
        options.integratedMedia.register(mcp,async()=>{
          if(res.destroyed||req.aborted)throw Error('request closed');
          const a=await policy.authorize(header,tool);
          if(!a.ok||res.destroyed||req.aborted)throw Error('forbidden');
          return {context:a.context,scopes:a.scopes};
        });
      }
      if(options.videoReferenceProbe)registerVideoReferenceProbe(mcp,async()=>{
        if(res.destroyed||req.aborted)throw Error('request closed');
        const fresh=await policy.authorize(req.headers.authorization,'social_check_video_reference');
        if(!fresh.ok||res.destroyed||req.aborted)throw Error('forbidden');
        return fresh;
      });
      if(options.videoStatus)registerVideoStatusTool(mcp,async()=>{
        if(res.destroyed||req.aborted)throw Error('request closed');
        const fresh=await policy.authorize(req.headers.authorization,'social_get_video_status');
        if(!fresh.ok||res.destroyed||req.aborted)throw Error('forbidden');
        return fresh;
      },options.videoStatus);
      if(options.videoPublication){
        const cancellation=new AbortController();
        res.once('close',()=>cancellation.abort());
        registerVideoPublicationTools(mcp,async(name)=>{
          if(cancellation.signal.aborted)throw Error('request closed');
          const fresh=await policy.authorize(req.headers.authorization,name);
          if(!fresh.ok||cancellation.signal.aborted)throw Error('forbidden');
          return fresh;
        },options.videoPublication,cancellation.signal);
      }
      if(options.videoUpload){
        const cancellation=new AbortController(),header=req.headers.authorization;
        res.once('close',()=>cancellation.abort());
        // Retain only the original bearer in the bounded worker's closure, never
        // on disk. Fresh policy authorization remains mandatory after HTTP closes.
        registerVideoUploadTools(mcp,async(name)=>{
          const fresh=await policy.authorize(header,name);
          if(!fresh.ok)throw Error('forbidden');
          return fresh;
        },options.videoUpload,cancellation.signal);
      }
      if(options.videoDraft){
        const cancellation=new AbortController();
        res.once('close',()=>cancellation.abort());
        registerVideoDraftTool(mcp,async()=>{
          if(res.destroyed||req.aborted||cancellation.signal.aborted)throw Error('request closed');
          const fresh=await policy.authorize(req.headers.authorization,'social_create_video_draft');
          if(!fresh.ok||res.destroyed||req.aborted||cancellation.signal.aborted)throw Error('forbidden');
          return fresh;
        },options.videoDraft,cancellation.signal);
      }
      if(options.videoCleanup){
        const cancellation=new AbortController();res.once('close',()=>cancellation.abort());
        registerVideoCleanupTools(mcp,async(tool)=>{
          const fresh=await policy.authorize(req.headers.authorization,tool);
          if(!fresh.ok||cancellation.signal.aborted)throw Error('forbidden');
          return fresh;
        },options.videoCleanup,cancellation.signal);
      }
      if(options.videoReceive){
        const cancellation=new AbortController();
        res.once('close',()=>cancellation.abort());
        registerVideoReceiveTool(mcp,async(tool)=>{
          const fresh=await policy.authorize(req.headers.authorization,tool);
          if(!fresh.ok||cancellation.signal.aborted)throw Error('forbidden');
          return fresh;
        },options.videoReceive,cancellation.signal);
      }
      if(options.videoIntake){
        const cancellation=new AbortController();
        res.once('close',()=>cancellation.abort());
        registerVideoIntakeTool(mcp,async()=>{
          if(res.destroyed||req.aborted||cancellation.signal.aborted)throw Error('request closed');
          const fresh=await policy.authorize(req.headers.authorization,'social_ingest_video');
          if(!fresh.ok||res.destroyed||req.aborted||cancellation.signal.aborted)throw Error('forbidden');
          return fresh;
        },options.videoIntake,cancellation.signal);
      }
      if(options.mediaIngestion)registerMediaIngestionTool(mcp,bindMediaRequest(policy,req.headers.authorization,options.mediaIngestion),async()=>{
        const fresh=await policy.authorize(req.headers.authorization,MEDIA_TOOL);
        if(fresh.ok)return null;
        return 'Bearer resource_metadata="'+policy.metadataUrl+'", error="'+(fresh.status===401?'invalid_token':'insufficient_scope')+'", error_description="Authorize media ingestion", scope="social:read '+MEDIA_SCOPE+'"';
      });
      if(fileProbe)registerChatGPTFileProbe(mcp,async()=>{
        const fresh=await policy.authorize(req.headers.authorization,tool==='social_check_image_bytes'?'social_check_image_bytes':'social_check_image_reference');
        if(!fresh.ok)throw Error('forbidden');return fresh;
      },options.byteProbe);
      const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
      const close=()=>{void mcp.close().catch(()=>{});};
      res.once('close',close);
      try{await mcp.connect(transport);await transport.handleRequest(req,res,msg);}
      catch{if(!res.headersSent&&!res.destroyed)send(res,500,{error:'Lab request failed'});else if(!res.writableEnded)res.end();close();}
    })().catch(()=>{if(!res.headersSent&&!res.destroyed)send(res,500,{error:'Lab request failed'});else if(!res.writableEnded)res.end();});
  });
  server.headersTimeout=5000;
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',()=>{server.off('error',reject);resolve();});});
  const addr=server.address();
  if(!addr||typeof addr==='string')throw Error('lab bind failed');
  host='127.0.0.1:'+addr.port;
  return {url:new URL('http://'+host+'/mcp'),metadataUrl:new URL('http://'+host+metadataPath),close:async()=>{
    await new Promise<void>((resolve,reject)=>{server.close(e=>e?reject(e):resolve());server.closeAllConnections();});
  }};
}
