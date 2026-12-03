// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAuthorizationEntry } from '../src/auth/authorization-entry.ts';
const resource='https://social.example.test/mcp';
const client='smm-lab-rp';
function valid(){return new URLSearchParams({resource,client_id:client,response_type:'code',redirect_uri:'http://127.0.0.1:18444/callback',scope:'social:read',state:'synthetic-state',code_challenge:'a'.repeat(43),code_challenge_method:'S256'});}
const check=(p:URLSearchParams)=>checkAuthorizationEntry(p,resource,client);
test('authorization ingress accepts exact resource and preregistered PKCE client',()=>{assert.equal(check(valid()),null);});
test('authorization ingress rejects missing, duplicate and foreign resource',()=>{
  const missing=valid();missing.delete('resource');assert.equal(check(missing),'invalid_target');
  const duplicate=valid();duplicate.append('resource',resource);assert.equal(check(duplicate),'invalid_target');
  const wrong=valid();wrong.set('resource',resource+'/');assert.equal(check(wrong),'invalid_target');
});
test('authorization ingress rejects alternate request flows and ambiguous parameters',()=>{
  for(const [name,value] of [['request_uri','urn:request'],['request','synthetic'],['client_id','other'],['response_type','token'],['response_mode','fragment'],['code_challenge_method','plain'],['code_challenge','short']]){
    const p=valid();p.set(name,value);assert.equal(check(p),'invalid_request',name);
  }
  const p=valid();p.append('client_id',client);assert.equal(check(p),'invalid_request');
});

test('confidential connector entry requires exact callback including path and trailing slash',()=>{
  const callback='https://chatgpt.com/connector/oauth/smm-ci-fixture';
  const p=valid();p.set('redirect_uri',callback);
  assert.equal(checkAuthorizationEntry(p,resource,client,callback),null);
  for(const other of [callback+'/',callback+'?x=1','https://chatgpt.com/connector/oauth/','https://chatgpt.com.example.test/connector/oauth/smm-ci-fixture']){
    p.set('redirect_uri',other);
    assert.equal(checkAuthorizationEntry(p,resource,client,callback),'invalid_request');
  }
});

test('optional locale hint does not relax resource, callback or PKCE validation',()=>{
  for(const locale of ['es','es-ES','es-ES en-US','zh-Hant-TW']){const p=valid();p.set('ui_locales',locale);assert.equal(check(p),null);}
  for(const locale of ['','es_ES','es\\nUS','https://example.test','a'.repeat(257)]){const p=valid();p.set('ui_locales',locale);assert.equal(check(p),'invalid_request');}
  const duplicate=valid();duplicate.append('ui_locales','es');duplicate.append('ui_locales','en');assert.equal(check(duplicate),'invalid_request');
  const wrong=valid();wrong.set('ui_locales','es');wrong.delete('resource');assert.equal(check(wrong),'invalid_target');
  const pkce=valid();pkce.set('ui_locales','es');pkce.set('code_challenge_method','plain');assert.equal(check(pkce),'invalid_request');
});
