// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import assert from 'node:assert/strict';
import { createIntrospector } from '../src/auth/introspection.ts';
import { McpResourcePolicy } from '../src/auth/mcp-resource.ts';

const chunks:Buffer[]=[];
for await(const chunk of process.stdin)chunks.push(Buffer.from(chunk));
const config=JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
  token:string;endpoint:string;clientId:string;clientSecret:string;issuer:string;resource:string;
  otherClientId:string;otherClientSecret:string;
};
// Decode only for diagnostic booleans. Never trust unverified JWT claims for access.
try {
  const payload=JSON.parse(Buffer.from(config.token.split('.')[1],'base64url').toString('utf8')) as Record<string,unknown>;
  console.log('Unverified token diagnostics:',JSON.stringify({
    issuer:payload.iss===config.issuer,
    exactAudience:payload.aud===config.resource||(Array.isArray(payload.aud)&&payload.aud.length===1&&payload.aud[0]===config.resource)
  }));
} catch { console.log('Unverified token diagnostics: opaque or unavailable'); }
const introspect=createIntrospector(config);
const claims=await introspect(config.token) as Record<string,unknown>;
// Print only boolean checks, never the token, subject or provider response.
console.log('Introspection checks:',JSON.stringify({
  active:claims.active===true,issuer:claims.iss===config.issuer,
  audience:claims.aud===config.resource||(Array.isArray(claims.aud)&&claims.aud.length===1&&claims.aud[0]===config.resource),
  subject:typeof claims.sub==='string',expiry:typeof claims.exp==='number',
  scope:typeof claims.scope==='string'&&claims.scope.split(' ').includes('social:read')
}));
const subject=claims.sub;
const policy=new McpResourcePolicy({issuer:config.issuer,resource:config.resource},{
  introspect,resolveBinding:async(issuer,sub)=>issuer===config.issuer&&sub===subject
    ? {actorId:'synthetic-owner',workspaceId:'synthetic-workspace',enabled:true}:null
});
const header='Bearer '+config.token;
const accepted=await policy.authorize(header,'social_get_receipt');
assert.equal(accepted.ok,true,'real issuer token did not satisfy strict resource policy');
const denied=await policy.authorize(header,'social_apply_publish');
assert.equal(denied.ok,false);
if(!denied.ok)assert.equal(denied.status,403);

const otherIntrospect=createIntrospector({endpoint:config.endpoint,clientId:config.otherClientId,clientSecret:config.otherClientSecret});
const otherClaims=await otherIntrospect(config.token) as Record<string,unknown>;
assert.equal(otherClaims.active,false,'unrelated confidential client must not introspect an active token');
console.log('PASS: unrelated confidential client cannot introspect resource token');
