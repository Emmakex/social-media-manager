// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createVideoDraftCandidate } from '../src/service/video-draft-candidate.ts';
import { parseVideoPlan } from '../src/core/linkedin-video-plan.ts';
const input={title:'Escenora | Vídeo',text:'Texto completo\n\n#Escenora',sha256:'b'.repeat(64),byteLength:32};
const identity={accountId:'linkedin-personal:'+'a'.repeat(64),owner:'urn:li:person:fixture'};
const access={context:{actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'mcp' as const},scopes:['social:read','social:draft']};
function fixture(){
  let records=0,reads=0,checks=0,failAt=0,wrong=false,changed=false;
  const create=createVideoDraftCandidate({now:()=>1000,
    drafts:{async create(raw){records++;const p=parseVideoPlan(raw);assert.equal(p.text,input.text);assert.equal(p.title,input.title);return p;}},
    resolveIdentity:async()=>identity,
    readUploadedReceipt:async(_owner,d)=>({...d,owner:identity.owner,video:changed&&reads?'urn:li:video:changed':'urn:li:video:fixture',parts:1}),
    readRange:async(d,first,last)=>{reads++;assert.deepEqual(d,{sha256:input.sha256,byteLength:input.byteLength});assert.equal(first,0);assert.equal(last,15);if(wrong)throw Error('broker rejects digest');return Buffer.alloc(16);}});
  const authorize=async()=>{if(++checks===failAt)throw Error('revoked');return access;};
  return {create,authorize,records:()=>records,reads:()=>reads,fail:(n:number)=>{failAt=n;},wrong:()=>{wrong=true;},change:()=>{changed=true;}};
}
test('draft-only service binds exact text and validated uploaded descriptor and returns only owner review URL',async()=>{
  const f=fixture(),v=await f.create(input,f.authorize,new AbortController().signal);
  assert.equal(f.records(),1);assert.equal(f.reads(),1);assert.equal(v.publicationEnabled,false);
  assert.equal(v.state,'drafted');assert.equal(v.reviewUrl,'https://social.kairoseth.com/owner/video/review?'+new URLSearchParams({draftId:v.draftId,planId:v.planId}));
  assert.deepEqual(Object.keys(v).sort(),['draftId','expiresAt','planId','publicationEnabled','reviewUrl','state']);
});
test('wrong scope, digest, changed receipt, revocation and aborted request never create a draft',async()=>{
  const f=fixture();
  await assert.rejects(f.create(input,async()=>({...access,scopes:['social:read']}),new AbortController().signal));assert.equal(f.reads(),0);
  await assert.rejects(f.create(input,f.authorize,AbortSignal.abort()));assert.equal(f.records(),0);
  f.wrong();await assert.rejects(f.create(input,f.authorize,new AbortController().signal));assert.equal(f.records(),0);
  const g=fixture();g.change();await assert.rejects(g.create(input,g.authorize,new AbortController().signal));assert.equal(g.records(),0);
  const h=fixture();h.fail(3);await assert.rejects(h.create(input,h.authorize,new AbortController().signal));assert.equal(h.records(),0);
});
