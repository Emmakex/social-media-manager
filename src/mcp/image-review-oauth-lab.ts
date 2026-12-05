// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Isolated loopback HTTP/SDK resource test only; never mounted by public connection.
import { createServer,type IncomingMessage,type ServerResponse } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { createImageReviewOAuthPolicy } from '../auth/image-review-oauth.ts';
import type { createOfflineImageReview } from '../service/offline-image-review.ts';

type Policy=ReturnType<typeof createImageReviewOAuthPolicy>;
type Review=Pick<Awaited<ReturnType<typeof createOfflineImageReview>>,'createServer'>;
const permitted=new Set(['initialize','notifications/initialized','ping','tools/list','tools/call']);
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const send=(res:ServerResponse,status:number,value:unknown,extra:Record<string,string>={})=>{
  res.writeHead(status,{'content-type':'application/json','cache-control':'no-store',...extra});
  res.end(JSON.stringify(value));
};
async function body(req:IncomingMessage){
  const chunks:Buffer[]=[];let n=0;
  for await(const part of req){const b=Buffer.from(part);n+=b.length;if(n>65536)throw Error('limit');chunks.push(b);}
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}
export async function startImageReviewOAuthLab(policy:Policy,review:Review){
  let host='';
  const metadataPath=new URL(policy.metadataUrl).pathname;
  const server=createServer({maxHeaderSize:8192,requestTimeout:10000},(req,res)=>{
    void (async()=>{
      if(req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!==host||req.headers.origin!==undefined){
        send(res,403,{error:'Forbidden'});return;
      }
      const seen=new Set<string>();
      for(let i=0;i<req.rawHeaders.length;i+=2){
        const k=req.rawHeaders[i].toLowerCase();
        if(['host','authorization','content-type','content-length','transfer-encoding','origin','cookie'].includes(k)&&seen.has(k)){
          send(res,400,{error:'Invalid headers'});return;
        }
        seen.add(k);
      }
      if(req.headers.cookie!==undefined||req.headers['transfer-encoding']!==undefined){
        send(res,400,{error:'Invalid headers'});return;
      }
      if(req.method==='GET'&&req.url===metadataPath){send(res,200,policy.metadata());return;}
      if(req.url!=='/mcp'){send(res,404,{error:'Not found'});return;}
      if(req.method!=='POST'){send(res,405,{error:'Method not allowed'},{allow:'POST'});return;}
      if(!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type']??'')){send(res,415,{error:'JSON required'});return;}
      if(Number(req.headers['content-length']??0)>65536){send(res,413,{error:'Body limit'});return;}
      let msg:unknown;
      try{msg=await body(req);}catch{send(res,400,{error:'Invalid request'});return;}
      if(!object(msg)||msg.jsonrpc!=='2.0'||typeof msg.method!=='string'||!permitted.has(msg.method)){
        send(res,400,{error:'Unsupported request'});return;
      }
      let tool:string|undefined;
      if(msg.method==='tools/call'){
        if(!object(msg.params)||typeof msg.params.name!=='string'){send(res,400,{error:'Invalid tool call'});return;}
        tool=msg.params.name;
      }
      const header=req.headers.authorization;
      const access=await policy.authorize(header,tool);
      if(!access.ok){
        send(res,access.status,{error:access.status===401?'Unauthorized':'Forbidden'},{'www-authenticate':access.challenge});return;
      }
      // Request-local header; re-introspect immediately inside the SDK tool callback.
      // No request can inherit another request's authorization or owner browser cookie.
      const mcp=review.createServer(async()=>{
        const fresh=await policy.authorize(header,tool);
        if(!fresh.ok)throw Error('forbidden');
        return fresh;
      });
      const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
      const close=()=>{void mcp.close().catch(()=>{});};
      res.once('close',close);
      try{await mcp.connect(transport);await transport.handleRequest(req,res,msg);}
      catch{if(!res.headersSent&&!res.destroyed)send(res,500,{error:'Lab request failed'});else if(!res.writableEnded)res.end();close();}
    })().catch(()=>{if(!res.headersSent&&!res.destroyed)send(res,500,{error:'Lab request failed'});else if(!res.writableEnded)res.end();});
  });
  server.headersTimeout=5000;
  await new Promise<void>((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',()=>{server.off('error',fail);ok();});});
  const address=server.address();if(!address||typeof address==='string')throw Error('lab bind failed');
  host='127.0.0.1:'+address.port;
  return {url:new URL('http://'+host+'/mcp'),metadataUrl:new URL('http://'+host+metadataPath),
    close:()=>new Promise<void>((ok,fail)=>{server.close(e=>e?fail(e):ok());server.closeAllConnections();})};
}
