// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Local mock-only protocol lab. No production listener, OAuth or actual publication.
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { invokePublicationTool } from './publication-tools.ts';
import type { Context, PublicationService } from '../service/publication-service.ts';

const id = z.string().min(1).max(256);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const schemas = {
  social_create_draft: z.strictObject({text:z.string().min(1).max(6000)}),
  social_plan_publish: z.strictObject({draftId:id,accountId:id}),
  social_preview_post: z.strictObject({draftId:id,planId:id}),
  social_apply_publish: z.strictObject({draftId:id,planId:id,hash}),
  social_get_receipt: z.strictObject({draftId:id,planId:id})
} as const;
const descriptions = {
  social_create_draft:'Create a synthetic draft in the authenticated lab workspace.',
  social_plan_publish:'Plan a mock publication to a synthetic account.',
  social_preview_post:'Preview a mock plan before independent owner approval.',
  social_apply_publish:'Submit an already owner-approved mock plan. Never publishes to a social network.',
  social_get_receipt:'Read the simulated submission state. No real provider verification.'
} as const;
type Name=keyof typeof schemas;

export function buildMockMcpServer(service:PublicationService,context:Context,allowApply=true){
  const server=new McpServer({name:'kairoseth-social-media-lab',version:'0.1.0'});
  for(const name of Object.keys(schemas) as Name[]){
    if(!allowApply&&name==='social_apply_publish')continue;
    server.registerTool(name,{description:descriptions[name],inputSchema:schemas[name]},async(args:unknown)=>{
      try{
        const result=await invokePublicationTool(service,context,name,args);
        return {content:[{type:'text' as const,text:JSON.stringify(result)}]};
      }catch{
        return {isError:true,content:[{type:'text' as const,text:'Operation rejected or unavailable in the mock lab.'}]};
      }
    });
  }
  return server;
}
const digest=(token:string)=>createHash('sha256').update(token).digest();
function reply(res:ServerResponse,status:number,message:string){
  res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});
  res.end(JSON.stringify({error:message}));
}
async function body(req:IncomingMessage){
  const chunks:Buffer[]=[];let total=0;
  for await(const part of req){
    const chunk=Buffer.isBuffer(part)?part:Buffer.from(part);
    total+=chunk.length;
    if(total>65536)throw Error('body limit');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

/** Binds only to IPv4 loopback on an ephemeral port. The caller supplies synthetic identity and token. */
export async function startMcpHttpLab(service:PublicationService,identity:Readonly<{actorId:string;workspaceId:string}>,token:string){
  if(!/^[a-f0-9]{64}$/.test(token)||!identity.actorId||!identity.workspaceId)throw Error('invalid lab configuration');
  const expected=digest(token);
  const context:Context=Object.freeze({actorId:identity.actorId,workspaceId:identity.workspaceId,channel:'mcp'});
  let allowedHost='';
  const http=createServer({requestTimeout:10000},(req,res)=>{
    void (async()=>{
      if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==allowedHost||req.headers.origin!==undefined){
        reply(res,403,'Forbidden');return;
      }
      if(req.url!=='/mcp'){reply(res,404,'Not found');return;}
      const auth=req.headers.authorization;
      if(typeof auth!=='string'||!/^Bearer [a-f0-9]{64}$/.test(auth)||!timingSafeEqual(expected,digest(auth.slice(7)))){
        res.setHeader('www-authenticate','Bearer');
        reply(res,401,'Unauthorized');return;
      }
      if(req.method!=='POST'){
        res.setHeader('allow','POST');reply(res,405,'Method not allowed');return;
      }
      if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??'')){
        reply(res,415,'JSON required');return;
      }
      if(Number(req.headers['content-length']??0)>65536){reply(res,413,'Payload too large');return;}
      let parsed:unknown;
      try{parsed=await body(req);}catch{if(!res.destroyed)reply(res,400,'Invalid JSON or body limit');return;}
      const mcp=buildMockMcpServer(service,context);
      const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
      const close=()=>{void mcp.close().catch(()=>{});};
      res.once('close',close);
      try{
        await mcp.connect(transport);
        await transport.handleRequest(req,res,parsed);
      }catch{
        if(!res.headersSent&&!res.destroyed)reply(res,500,'Lab request failed');
        else if(!res.writableEnded)res.end();
        close();
      }
    })().catch(()=>{if(!res.headersSent&&!res.destroyed)reply(res,500,'Lab request failed');else if(!res.writableEnded)res.end();});
  });
  http.headersTimeout=5000;
  await new Promise<void>((resolve,reject)=>{
    http.once('error',reject);http.listen(0,'127.0.0.1',()=>{http.off('error',reject);resolve();});
  });
  const addr=http.address();
  if(!addr||typeof addr==='string')throw Error('lab bind failed');
  allowedHost='127.0.0.1:'+addr.port;
  return {url:new URL('http://'+allowedHost+'/mcp'),close:async()=>{
    await new Promise<void>((resolve,reject)=>{http.close(err=>err?reject(err):resolve());http.closeAllConnections();});
  }};
}
