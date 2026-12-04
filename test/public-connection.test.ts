// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { origin,resource,issuer,clientId,selectRoute,validOAuthForm,authorizationMetadata,authorizationPath,tokenPath,revocationPath,introspectionPath,asMetadataPath } from '../src/runtime/connection-routing.ts';
import { parseResourceConfig,parseDraftConnectionConfig,parseOwnerReviewConfig,parsePublicationConfig } from '../src/runtime/public-connection.ts';
const callback='https://chatgpt.com/connector/oauth/smm-ci-fixture';
const basic='Basic '+Buffer.from(clientId+':synthetic-secret').toString('base64');
const params=()=>new URLSearchParams({resource,client_id:clientId,response_type:'code',redirect_uri:callback,scope:'social:read',state:'synthetic',code_challenge:'a'.repeat(43),code_challenge_method:'S256'});
test('public routing allows only designated realm, protocol and assets',()=>{
  assert.equal(selectRoute('GET',authorizationPath+'?'+params(),callback)?.target,'issuer');
  for(const p of ['/admin','/realms/master','/realms/smm-lab/.well-known/openid-configuration',introspectionPath,'/resources/../admin','/resources/%2e%2e/admin','//example.test/mcp','/mcp?x=1'])assert.equal(selectRoute('GET',p,callback),null,p);
  assert.equal(selectRoute('POST',introspectionPath,callback),null);
  assert.equal(selectRoute('POST',tokenPath,callback)?.kind,'token');
  assert.equal(selectRoute('POST',revocationPath,callback)?.kind,'revoke');
  assert.equal(selectRoute('GET',asMetadataPath,callback)?.target,'metadata');
  assert.equal(selectRoute('GET','/resources/version/login/keycloak/css/login.css',callback)?.target,'issuer');
  for(const [k,v] of [['redirect_uri',callback+'/'],['scope','social:apply'],['resource',resource+'/'],['code_challenge_method','plain']]){
    const p=params();p.set(k,v);assert.equal(selectRoute('GET',authorizationPath+'?'+p,callback),null,k);
  }
  assert.equal(authorizationMetadata().issuer,issuer);assert.deepEqual(authorizationMetadata().scopes_supported,['social:read']);
});
test('token and refresh require exact resource binding and confidential client',()=>{
  const p=new URLSearchParams({grant_type:'authorization_code',code:'synthetic',code_verifier:'a'.repeat(43),redirect_uri:callback,resource});
  assert.equal(validOAuthForm('token',p.toString(),callback,basic),true);
  assert.equal(validOAuthForm('token',p.toString(),callback,undefined),false);
  assert.equal(validOAuthForm('token',p.toString()+'&resource='+encodeURIComponent(resource),callback,basic),false);
  p.set('resource',origin+'/other');assert.equal(validOAuthForm('token',p.toString(),callback,basic),false);
  const refresh=new URLSearchParams({grant_type:'refresh_token',refresh_token:'synthetic',resource});
  assert.equal(validOAuthForm('token',refresh.toString(),callback,basic),true);
  refresh.set('scope','social:apply');assert.equal(validOAuthForm('token',refresh.toString(),callback,basic),false);
  assert.equal(validOAuthForm('token','grant_type=client_credentials',callback,basic),false);
  assert.equal(validOAuthForm('revoke','token=synthetic&token_type_hint=refresh_token',callback,basic),true);
});
test('resource config pins real issuer and independent owner binding',()=>{
  const c={resource,issuer,clientId:resource,clientSecret:'a'.repeat(64),subject:'12345678-1234-1234-1234-123456789abc',actorId:'smm-owner',workspaceId:'smm-owner-workspace'};
  assert.deepEqual(parseResourceConfig(c),c);
  assert.throws(()=>parseResourceConfig({...c,issuer:'https://other.example.test/'}));
  assert.throws(()=>parseResourceConfig({...c,clientId}));
  assert.throws(()=>parseResourceConfig({...c,publicationEnabled:true}));
});

test('ChatGPT authorization URL with ui_locales is forwarded without relaxing the allowlist',()=>{
  const p=params();p.set('ui_locales','es-ES');const url=authorizationPath+'?'+p;
  assert.deepEqual(selectRoute('GET',url,callback),{target:'issuer',path:url});
  p.set('request_uri','urn:unexpected');assert.equal(selectRoute('GET',authorizationPath+'?'+p,callback),null);
  p.delete('request_uri');p.set('redirect_uri',callback+'/');assert.equal(selectRoute('GET',authorizationPath+'?'+p,callback),null);
});

test('draft ingress mode permits only read and draft consent; old status mode remains unchanged',()=>{
  const p=params();p.set('scope','social:read social:draft');
  assert.equal(selectRoute('GET',authorizationPath+'?'+p,callback),null);
  assert.equal(selectRoute('GET',authorizationPath+'?'+p,callback,'drafts')?.target,'issuer');
  for(const scope of ['social:draft','social:read social:draft social:apply','social:read social:read','openid social:read']){
    p.set('scope',scope);assert.equal(selectRoute('GET',authorizationPath+'?'+p,callback,'drafts'),null);
  }
  assert.deepEqual(authorizationMetadata('drafts').scopes_supported,['social:read','social:draft']);
  const refresh=new URLSearchParams({grant_type:'refresh_token',refresh_token:'synthetic',resource,scope:'social:read social:draft'});
  assert.equal(validOAuthForm('token',refresh.toString(),callback,basic),false);
  assert.equal(validOAuthForm('token',refresh.toString(),callback,basic,'drafts'),true);
  refresh.set('scope','social:read social:apply');
  assert.equal(validOAuthForm('token',refresh.toString(),callback,basic,'drafts'),false);
});
test('draft config pins account and local database, rejects publication flags and expired binding',()=>{
  const c={mode:'drafts',publicationEnabled:false,accountId:'linkedin-personal:'+'a'.repeat(64),accountExpiresAt:1000,mongoUri:'mongodb://smm_draft_writer:'+'b'.repeat(64)+'@127.0.0.1:27018/smm_owner_drafts'};
  assert.equal(parseDraftConnectionConfig(c,1000).accountId,c.accountId);
  for(const x of [{...c,publicationEnabled:true},{...c,accountExpiresAt:61},{...c,accountId:'mock'},{...c,mongoUri:c.mongoUri.replace('27018','27017')},{...c,secret:'unexpected'}])assert.throws(()=>parseDraftConnectionConfig(x,1000));
});

test('owner review configuration refuses submission flag, shared database and plaintext verifier',()=>{
  const c={mode:'owner-review',publicationEnabled:false,mongoUri:'mongodb://smm_review_writer:'+'a'.repeat(64)+'@127.0.0.1:27018/smm_owner_approvals',verifier:{salt:'b'.repeat(64),digest:'c'.repeat(128)}};
  assert.equal(parseOwnerReviewConfig(c).mongoUri,c.mongoUri);
  for(const x of [{...c,publicationEnabled:true},{...c,mongoUri:c.mongoUri.replace('smm_owner_approvals','smm_owner_drafts')},{...c,verifier:'secret'},{...c,password:'secret'}])assert.throws(()=>parseOwnerReviewConfig(x));
});

test('publication mode requires explicit private gate and separate execution identity',()=>{
  const cfg={mode:'linkedin-publication',publicationEnabled:true,mongoUri:'mongodb://smm_execution_writer:'+'a'.repeat(64)+'@127.0.0.1:27018/smm_owner_approvals',gate:{epoch:'b'.repeat(64),createdAfter:1000}};
  assert.equal(parsePublicationConfig(cfg,1000).gate.createdAfter,1000);
  for(const x of [{...cfg,publicationEnabled:false},{...cfg,mongoUri:cfg.mongoUri.replace('smm_execution_writer','smm_review_writer')},{...cfg,gate:{...cfg.gate,createdAfter:1001}},{...cfg,extra:true}])assert.throws(()=>parsePublicationConfig(x,1000));
});
