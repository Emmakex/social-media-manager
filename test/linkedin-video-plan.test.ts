// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVideoPlan,videoPlanHash,assertApprovedVideoPlan } from '../src/core/linkedin-video-plan.ts';
const p={schema:'linkedin-single-video-v1',workspaceId:'smm-owner-workspace',draftId:'12345678-1234-4234-8234-123456789abc',planId:'22345678-1234-4234-8234-123456789abc',accountId:'linkedin-personal:'+'a'.repeat(64),revision:1,title:'Escenora | Video',text:'Escenora | producción\n\n#Escenora',visibility:'PUBLIC',expiresAt:2000,video:{sha256:'b'.repeat(64),byteLength:149254193}};
test('generic video plan is immutable and binds exact title, text, account, original, expiry and provider format',()=>{
  const h=videoPlanHash(p),plan=assertApprovedVideoPlan(p,h,p.video,1000);
  assert.ok(Object.isFrozen(plan)&&Object.isFrozen(plan.video));
  assert.equal(plan.text,p.text);
  for(const v of [{...p,text:'different'},{...p,title:'different'},{...p,accountId:'linkedin-personal:'+'c'.repeat(64)},{...p,expiresAt:2001},{...p,video:{...p.video,sha256:'d'.repeat(64)}}])
    assert.throws(()=>assertApprovedVideoPlan(v,h,p.video,1000));
  assert.throws(()=>assertApprovedVideoPlan(p,h,p.video,2000));
  assert.throws(()=>assertApprovedVideoPlan(p,h,{...p.video,byteLength:10},1000));
  assert.throws(()=>parseVideoPlan({...p,video:{...p.video,path:'/tmp/file.mp4'}}));
  assert.throws(()=>parseVideoPlan({...p,video:{...p.video,videoUrn:'urn:li:video:fixture'}}));
  assert.throws(()=>parseVideoPlan({...p,visibility:'CONNECTIONS'}));
});
