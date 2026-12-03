// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Confidential-client token + actual status-only MCP in disposable CI.
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createIntrospector } from '../src/auth/introspection.ts';
import { McpResourcePolicy } from '../src/auth/mcp-resource.ts';
import { startOAuthHttpLab } from '../src/mcp/oauth-http-lab.ts';
import { PublicationService } from '../src/service/publication-service.ts';
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('CI only');
const chunks:Buffer[]=[];
for await(const chunk of process.stdin)chunks.push(Buffer.from(chunk));
const c=JSON.parse(Buffer.concat(chunks).toString('utf8')) as {token:string;endpoint:string;clientId:string;clientSecret:string;issuer:string;resource:string;expectedSubject:string};
const policy=new McpResourcePolicy({resource:c.resource,issuer:c.issuer},{
  introspect:createIntrospector(c),resolveBinding:async(i,s)=>i===c.issuer&&s===c.expectedSubject?{actorId:'synthetic-owner',workspaceId:'synthetic-workspace',enabled:true}:null,connectionOnly:true,draftOnly:true
});
// This transport mode must never touch a publication service or a database.
const forbidden=new Proxy({} as PublicationService,{get(){throw Error('publication service accessed');}});
const app=await startOAuthHttpLab(forbidden,policy,{connectionOnly:true,draftOnly:true});
const client=new Client({name:'confidential-connection-ci',version:'0.1.0'});
try{
  await client.connect(new StreamableHTTPClientTransport(app.url,{requestInit:{headers:{authorization:'Bearer '+c.token}}}));
  const tools=(await client.listTools()).tools;
  assert.deepEqual(tools.map(t=>t.name),['social_get_status']);
  const result=await client.callTool({name:'social_get_status',arguments:{}});
  assert.deepEqual(result.structuredContent,{service:'social-media-manager',mode:'connection-check',publicationEnabled:false});
  assert.notEqual(result.isError,true);
  console.log('PASS: confidential client token accepted by authenticated status-only MCP');
}catch{console.error('CONFIDENTIAL CONNECTION CHECK FAILED');process.exitCode=1;}
finally{await client.close();await app.close();}
