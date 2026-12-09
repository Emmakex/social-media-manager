// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Dedicated loopback HTTP transport. TLS termination and trusted ingress are
// deployment prerequisites; no public binding, DNS or proxy registration here.
import { createServer,type IncomingMessage,type ServerResponse } from 'node:http';
import type { createMultimediaIssuerRelay } from './image-unified-issuer-relay.ts';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { createUnifiedImageComposition } from '../service/image-unified-composition.ts';
import { IMAGE_UNIFIED_HOST,IMAGE_UNIFIED_RESOURCE,IMAGE_UNIFIED_METADATA,selectUnifiedImageRoute } from './image-unified-routing.ts';
type Boundary=Pick<Awaited<ReturnType<typeof createUnifiedImageComposition>>,'metadata'|'metadataUrl'|'authorize'|'createServer'|'ownerWeb'>;
const permitted=new Set(['initialize','notifications/initialized','ping','tools/list','tools/call']);
const sensitive=new Set(['host','authorization','cookie','origin','content-type','content-length','transfer-encoding','mcp-session-id','mcp-protocol-version']);
const object=(x:unknown):x is Record<string,unknown>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const reply=(res:ServerResponse,status:number,value:unknown,extra:Record<string,string>={})=>{
  res.writeHead(status,{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff',...extra});res.end(JSON.stringify(value));
};
async function readBody(req:IncomingMessage,max:number){
  const length=req.headers['content-length'];
  if(length!==undefined&&(!/^\d{1,5}$/.test(length)||Number(length)>max))throw Error('body limit');
  const chunks:Buffer[]=[];let total=0;
  for await(const part of req){const b=Buffer.from(part);total+=b.length;if(total>max)throw Error('body limit');chunks.push(b);}
  if(length!==undefined&&total!==Number(length))throw Error('body length mismatch');
  return new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks));
}
export async function startUnifiedImageHttp(boundary:Boundary,port=0,issuerRelay?:ReturnType<typeof createMultimediaIssuerRelay>){
  if(!Number.isInteger(port)||port<0||port>65535||
    boundary.metadataUrl!=='https://'+IMAGE_UNIFIED_HOST+IMAGE_UNIFIED_METADATA||
    boundary.metadata().resource!==IMAGE_UNIFIED_RESOURCE)throw Error('invalid multimedia HTTP configuration');
  let stopping=false;
  const server=createServer({maxHeaderSize:16384,requestTimeout:10000},(req,res)=>{
    const active=()=>!stopping&&!res.destroyed&&!req.aborted;
    void (async()=>{
      if(!active()||req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==IMAGE_UNIFIED_HOST){reply(res,403,{error:'Forbidden'});return;}
      const seen=new Set<string>();
      for(let i=0;i<req.rawHeaders.length;i+=2){
        const k=req.rawHeaders[i].toLowerCase();
        if(sensitive.has(k)&&seen.has(k)){reply(res,400,{error:'Invalid headers'});return;}seen.add(k);
      }
      if(req.headers['transfer-encoding']!==undefined){reply(res,400,{error:'Invalid headers'});return;}
      const method=req.method??'',url=req.url??'',route=selectUnifiedImageRoute(method,url);
      if(!route){if(issuerRelay&&await issuerRelay.handle(req,res))return;reply(res,404,{error:'Not found'});return;}
      if(route==='owner'){
        if(req.headers.authorization!==undefined||req.headers['mcp-session-id']!==undefined){reply(res,400,{error:'Invalid owner request'});return;}
        let body:string;try{body=await readBody(req,4096);}catch{if(active())reply(res,400,{error:'Invalid owner request'});return;}
        if(!active())return;
        const result=await boundary.ownerWeb({method,url,origin:req.headers.origin,cookie:req.headers.cookie,
          contentType:req.headers['content-type'],body});
        if(active()){res.writeHead(result.status,result.headers);res.end(result.body);}return;
      }
      // Browser cookies must never cross the MCP or metadata boundary.
      if(req.headers.cookie!==undefined||req.headers.origin!==undefined||req.headers['mcp-session-id']!==undefined){
        reply(res,400,{error:'Invalid MCP headers'});return;
      }
      if(route==='metadata'){reply(res,200,boundary.metadata());return;}
      const header=req.headers.authorization;
      const deny=(a:{status:401|403;challenge:string})=>reply(res,a.status,{error:a.status===401?'Unauthorized':'Forbidden'},{'www-authenticate':a.challenge});
      if(!header){const a=await boundary.authorize(undefined);if(active()){if(!a.ok)deny(a);else reply(res,401,{error:'Unauthorized'});}return;}
      if(method!=='POST'){
        const a=await boundary.authorize(header);if(!active())return;
        if(!a.ok){deny(a);return;}reply(res,405,{error:'Method not allowed'},{allow:'POST'});return;
      }
      if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??'')){reply(res,415,{error:'JSON required'});return;}
      let msg:unknown;try{msg=JSON.parse(await readBody(req,65536));}catch{if(active())reply(res,400,{error:'Invalid JSON or body limit'});return;}
      if(!object(msg)||msg.jsonrpc!=='2.0'||typeof msg.method!=='string'||!permitted.has(msg.method)){
        reply(res,400,{error:'Unsupported request'});return;
      }
      let tool:string|undefined;
      if(msg.method==='tools/call'){
        if(!object(msg.params)||typeof msg.params.name!=='string'||!Object.hasOwn(msg,'id')||
          (typeof msg.id!=='string'&&typeof msg.id!=='number')){reply(res,400,{error:'Invalid tool call'});return;}
        tool=msg.params.name;
      }
      const access=await boundary.authorize(header,tool);
      if(!active())return;
      if(!access.ok){deny(access);return;}
      const mcp=await boundary.createServer(header,active);
      if(!active()){await mcp.close();return;}
      const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
      const close=()=>{void mcp.close().catch(()=>{});};
      res.once('close',close);
      try{await mcp.connect(transport);await transport.handleRequest(req,res,msg);}
      catch{if(active()&&!res.headersSent)reply(res,500,{error:'Multimedia operation unavailable or uncertain'});else if(!res.writableEnded&&!res.destroyed)res.end();close();}
    })().catch(()=>{if(active()&&!res.headersSent)reply(res,500,{error:'Multimedia operation unavailable or uncertain'});else if(!res.writableEnded&&!res.destroyed)res.end();});
  });
  server.headersTimeout=5000;
  server.maxConnections=32;
  await new Promise<void>((ok,fail)=>{server.once('error',fail);server.listen(port,'127.0.0.1',()=>{server.off('error',fail);ok();});});
  const address=server.address();if(!address||typeof address==='string')throw Error('multimedia bind failed');
  return Object.freeze({port:address.port,host:IMAGE_UNIFIED_HOST,resource:IMAGE_UNIFIED_RESOURCE,
    close:async()=>{stopping=true;await new Promise<void>((ok,fail)=>{server.close(e=>e?fail(e):ok());server.closeIdleConnections();});}});
}
