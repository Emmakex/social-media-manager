// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { selectMultimediaIssuerRoute,validMultimediaOAuthForm,stripMultimediaOwnerCookies,multimediaAuthorizationMetadata,MULTIMEDIA_AUTH,MULTIMEDIA_TOKEN,MULTIMEDIA_REVOKE,MULTIMEDIA_AS_METADATA } from '../src/runtime/image-unified-issuer-routing.ts';
import { IMAGE_UNIFIED_RESOURCE } from '../src/runtime/image-unified-routing.ts';
import { IMAGE_UNIFIED_CLIENT,IMAGE_UNIFIED_ISSUER } from '../src/runtime/image-unified-config.ts';
const callback='https://chatgpt.com/connector/oauth/synthetic-multimedia';
const entry={client_id:IMAGE_UNIFIED_CLIENT,response_type:'code',redirect_uri:callback,scope:'social:read social:draft social:apply social:media:ingest',
  state:'fixture',code_challenge:'a'.repeat(43),code_challenge_method:'S256',resource:IMAGE_UNIFIED_RESOURCE};
const auth=(v:Record<string,string>)=>MULTIMEDIA_AUTH+'?'+new URLSearchParams(v);
test('multimedia issuer exact routes, callback, resource and scope family',()=>{
  const select=(m:string,u:string)=>selectMultimediaIssuerRoute(m,u,callback);
  assert.equal(select('GET',auth(entry))?.kind,'auth');
  assert.equal(select('GET',MULTIMEDIA_AS_METADATA)?.kind,'metadata');
  assert.equal(multimediaAuthorizationMetadata().issuer,IMAGE_UNIFIED_ISSUER);
  for(const x of [{client_id:'smm-chatgpt'},{resource:'https://social.kairoseth.com/mcp'},{redirect_uri:callback+'x'},{scope:'social:read social:apply'},{scope:'social:read social:read'},{scope:'social:read unknown'},{code_challenge_method:'plain'}])assert.equal(select('GET',auth({...entry,...x})),null);
  assert.equal(select('GET',auth(entry)+'&resource='+encodeURIComponent(IMAGE_UNIFIED_RESOURCE)),null);
  for(const path of ['/admin','/realms/master','/realms/smm/protocol/openid-connect/token','/realms/smm-multimedia/protocol/openid-connect/token/introspect','/resources/../admin','/resources/%2e%2e/admin'])assert.equal(select('POST',path),null);
  assert.equal(select('GET',MULTIMEDIA_TOKEN),null);assert.equal(select('POST',MULTIMEDIA_TOKEN)?.kind,'token');
  assert.equal(select('POST',MULTIMEDIA_REVOKE)?.kind,'revoke');
});
test('token and revoke forms require confidential client, exact resource and callback; owner cookies never cross',()=>{
  const header='Basic '+Buffer.from(IMAGE_UNIFIED_CLIENT+':fixture-secret').toString('base64');
  const code={grant_type:'authorization_code',code:'fixture',code_verifier:'a'.repeat(43),redirect_uri:callback,resource:IMAGE_UNIFIED_RESOURCE};
  const form=(v:Record<string,string>)=>new URLSearchParams(v).toString();
  assert.equal(validMultimediaOAuthForm('token',form(code),callback,header),true);
  for(const x of [{resource:'https://social.kairoseth.com/mcp'},{redirect_uri:callback+'x'},{code_verifier:'short'},{client_id:'smm-chatgpt'}])assert.equal(validMultimediaOAuthForm('token',form({...code,...x}),callback,header),false);
  assert.equal(validMultimediaOAuthForm('token',form(code)+'&client_secret=fixture',callback,header),false);
  assert.equal(validMultimediaOAuthForm('token',form(code),callback,'Bearer fixture'),false);
  assert.equal(validMultimediaOAuthForm('token',form({grant_type:'refresh_token',refresh_token:'fixture',scope:'social:read social:media:ingest'}),callback,header),true);
  assert.equal(validMultimediaOAuthForm('token',form({grant_type:'refresh_token',refresh_token:'fixture',scope:'social:read social:apply'}),callback,header),false);
  assert.equal(validMultimediaOAuthForm('revoke',form({token:'fixture'}),callback,header),true);
  assert.equal(stripMultimediaOwnerCookies('__Host-smm-owner=a; __Host-smm-image-owner=b; __Host-smm-image-execution-owner=c; AUTH_SESSION_ID=fixture'),'AUTH_SESSION_ID=fixture');
});
