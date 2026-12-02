// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { McpResourcePolicy, toolScopes } from '../src/auth/mcp-resource.ts';

const cfg={resource:'https://social.example.test/mcp',issuer:'https://identity.example.test/'};
const now=1700000000000;
const claims={active:true,iss:cfg.issuer,sub:'synthetic-subject',aud:cfg.resource,exp:now/1000+60,scope:'social:read social:draft'};
function fixture(patch:Record<string,unknown>={},enabled=true){
  let inspected=0;
  const policy=new McpResourcePolicy(cfg,{
    introspect:async(token)=>{inspected++;assert.equal(token,'synthetic-token');return {...claims,...patch};},
    resolveBinding:async(issuer,subject)=>issuer===cfg.issuer&&subject===claims.sub?{actorId:'server-actor',workspaceId:'server-workspace',enabled}:null,
    now:()=>now
  });
  return {policy,inspected:()=>inspected};
}
const bearer='Bearer synthetic-token';
test('protected-resource metadata is canonical and lists only declared scopes',()=>{
  const {policy}=fixture();
  assert.equal(policy.metadataUrl,'https://social.example.test/.well-known/oauth-protected-resource/mcp');
  assert.deepEqual(policy.metadata(),{resource:cfg.resource,authorization_servers:[cfg.issuer],scopes_supported:[...new Set(Object.values(toolScopes))],bearer_methods_supported:['header']});
  assert.throws(()=>new McpResourcePolicy({...cfg,resource:'http://social.example.test/mcp'},{introspect:async()=>null,resolveBinding:async()=>null}));
});
test('valid token produces server-resolved actor and workspace, not claim-supplied identity',async()=>{
  const {policy}=fixture({actorId:'injected',workspaceId:'injected',channel:'owner-ui'});
  const r=await policy.authorize(bearer,'social_create_draft');
  assert.equal(r.ok,true);
  if(r.ok)assert.deepEqual(r.context,{actorId:'server-actor',workspaceId:'server-workspace',channel:'mcp'});
  assert.equal((await policy.authorize(bearer)).ok,true);
});
test('missing or malformed credentials are rejected before introspection',async()=>{
  const f=fixture();
  for(const header of [undefined,'Basic abc','Bearer bad token','Bearer '+ 'x'.repeat(8192)]){
    const r=await f.policy.authorize(header);
    assert.equal(r.ok,false);
    if(!r.ok){assert.equal(r.status,401);assert.match(r.challenge,/resource_metadata=/);}
  }
  assert.equal(f.inspected(),0);
});
test('inactive, wrong issuer, wrong audience, expired and premature tokens fail closed',async()=>{
  for(const patch of [{active:false},{iss:'https://other.example.test/'},{aud:'https://api.linkedin.com'},{aud:[cfg.resource,'other']},{exp:now/1000},{exp:undefined},{nbf:now/1000+1},{sub:''},{scope:undefined}]){
    const {policy}=fixture(patch);
    const r=await policy.authorize(bearer);
    assert.equal(r.ok,false,JSON.stringify(patch));
    if(!r.ok)assert.equal(r.status,401);
  }
  assert.equal((await fixture({aud:[cfg.resource]}).policy.authorize(bearer)).ok,true);
});
test('scope enforcement cannot expose approval or allow unscoped apply',async()=>{
  const {policy}=fixture();
  const r=await policy.authorize(bearer,'social_apply_publish');
  assert.equal(r.ok,false);
  if(!r.ok){assert.equal(r.status,403);assert.match(r.challenge,/scope="social:apply"/);}
  assert.equal((await policy.authorize(bearer,'social_approve')).ok,false);
  assert.equal((await fixture({scope:'social:apply'}).policy.authorize(bearer,'social_apply_publish')).ok,true);
});
test('disabled and unmapped identities and authorization backend errors fail closed',async()=>{
  assert.equal((await fixture({},false).policy.authorize(bearer)).ok,false);
  assert.equal((await fixture({sub:'unmapped'}).policy.authorize(bearer)).ok,false);
  const policy=new McpResourcePolicy(cfg,{introspect:async()=>{throw Error('unavailable');},resolveBinding:async()=>null});
  assert.equal((await policy.authorize(bearer)).ok,false);
});
