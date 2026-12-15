// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,chmod,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { OwnerSessions,scopedOwnerSession } from '../src/runtime/owner-session.ts';
import { createVideoPostStore } from '../src/storage/video-post-store.ts';
import { createVideoPublication } from '../src/service/video-publication.ts';
import { buildVideoPostPayload } from '../src/providers/linkedin-video-upload-https.ts';
import { draft } from '../src/runtime/video-owner-post.ts';
const context={actorId:'smm-owner',workspaceId:'smm-owner-workspace',channel:'owner-ui' as const};
const access={context:{...context,channel:'mcp' as const},scopes:['social:read','social:apply']};
const d='12345678-1234-4234-8234-123456789abc',p='22345678-1234-4234-8234-123456789abc';
const identity={accountId:'linkedin-personal:'+'a'.repeat(64),owner:'urn:li:person:fixture'},descriptor={sha256:'b'.repeat(64),byteLength:32};
async function fixture(fn:(f:Awaited<ReturnType<typeof make>>)=>Promise<void>){
  const root=await mkdtemp(join(tmpdir(),'smm-vpost-'));await chmod(root,0o700);
  try{await fn(await make(root));}finally{await rm(root,{recursive:true,force:true});}
}
async function make(root:string){
  let now=1000,epoch='c'.repeat(64),text=draft.commentary,available=true,ambiguous=false,sends=0,probes=0,member=identity;
  const shared=new OwnerSessions(async()=>true,()=>now),sessions=scopedOwnerSession(shared,'video-publication');
  const token=await sessions.login('f'.repeat(64));assert.ok(token);
  const store=createVideoPostStore(root,()=>now),signal=new AbortController().signal;
  const service=createVideoPublication({store,sessions,now:()=>now,gate:async()=>({epoch,createdAfter:1}),
    readPlan:async()=>({schema:'linkedin-single-video-v1',workspaceId:context.workspaceId,draftId:d,planId:p,accountId:identity.accountId,revision:1,title:draft.title,text,visibility:'PUBLIC',expiresAt:5000,video:descriptor}),
    resolveIdentity:async()=>member,readUploadedReceipt:async()=>({...descriptor,owner:identity.owner,video:'urn:li:video:fixture',parts:1}),
    verifyAvailable:async()=>{probes++;if(!available)throw Error('processing');},
    send:async(i,r,caption,title)=>{
      sends++;assert.equal(caption,draft.commentary);assert.equal(title,draft.title);
      const body=JSON.parse(buildVideoPostPayload(i.owner,r.video,caption,title));
      assert.ok(body.commentary.includes('Escenora'));assert.equal(body.content.media.id,r.video);
      if(ambiguous)throw Error('lost response');
      return {state:'accepted',providerId:'urn:li:share:123',httpStatus:201};
    }});
  return {root,store,service,token,shared,signal,sends:()=>sends,probes:()=>probes,switchAccount:()=>{member={...identity,accountId:'linkedin-personal:'+'d'.repeat(64)};},change:()=>{text+=' changed';},rotate:()=>{epoch='e'.repeat(64);},expire:()=>{now=5000;},pending:()=>{available=false;},ambiguous:()=>{ambiguous=true;}};
}
test('exact caption and video require explicit independent approval and one durable attempt',async()=>{
  await fixture(async f=>{
    const v=await f.service.review(context,f.token,d,p);assert.equal(v.text,draft.commentary);
    await assert.rejects(f.service.apply(d,p,v.hash,async()=>access,f.signal));
    await assert.rejects(f.service.approve(context,f.token,d,p,v.hash,v.csrf,'yes'));
    await f.service.approve(context,f.token,d,p,v.hash,v.csrf,'publish-once');
    assert.equal(f.sends(),0);
    await assert.rejects(f.service.apply(d,p,v.hash,async()=>({...access,scopes:['social:read']}),f.signal));
    const r=await f.service.apply(d,p,v.hash,async()=>access,f.signal);assert.equal(r.state,'accepted');
    await assert.rejects(f.service.apply(d,p,v.hash,async()=>access,f.signal));assert.equal(f.sends(),1);
    assert.equal((await f.service.status(p,async()=>access)).providerId,'urn:li:share:123');
    f.expire();assert.equal((await f.service.status(p,async()=>access)).state,'accepted');
  });
});
test('legacy journal denies republication, ambiguous outcome never retries, changed text and gate deny',async()=>{
  await fixture(async f=>{
    const key=createHash('sha256').update(JSON.stringify(['video-post-once',identity.owner,descriptor.sha256])).digest('hex');
    await writeFile(join(f.root,key+'.post.jsonl'),'legacy\n',{mode:0o600});
    await assert.rejects(f.service.review(context,f.token,d,p));assert.equal(f.sends(),0);
  });
  for(const mode of ['text','gate','pending','unknown']){
    await fixture(async f=>{
      const v=await f.service.review(context,f.token,d,p);
      await f.service.approve(context,f.token,d,p,v.hash,v.csrf,'publish-once');
      if(mode==='text')f.change();if(mode==='gate')f.rotate();if(mode==='pending')f.pending();if(mode==='unknown')f.ambiguous();
      if(mode==='unknown'){
        assert.equal((await f.service.apply(d,p,v.hash,async()=>access,f.signal)).state,'unknown');
        await assert.rejects(f.service.apply(d,p,v.hash,async()=>access,f.signal));assert.equal(f.sends(),1);
      }else{await assert.rejects(f.service.apply(d,p,v.hash,async()=>access,f.signal));assert.equal(f.sends(),0);}
    });
  }
});

test('receipt recovers only current browser-approved hash for owner with apply scope, without provider IO',async()=>{
  await fixture(async f=>{
    const v=await f.service.review(context,f.token,d,p);
    await assert.rejects(f.service.status(p,async()=>access));
    await f.service.approve(context,f.token,d,p,v.hash,v.csrf,'publish-once');
    const read=async()=>({...access,scopes:['social:read']});
    assert.equal((await f.service.status(p,read)).approval,undefined);
    await assert.rejects(f.service.status(p,async()=>({...access,context:{...access.context,actorId:'other'}})));
    await assert.rejects(f.service.status(p,async()=>({...access,context:{...access.context,workspaceId:'other'}})));
    await assert.rejects(f.service.status(p,async()=>({...access,context})));
    await assert.rejects(f.service.status(p,async()=>({...access,scopes:['social:apply']})));
    let calls=0;
    assert.equal((await f.service.status(p,async()=>++calls===1?access:await read())).approval,undefined);
    const r=await f.service.status(p,async()=>access);
    assert.deepEqual(r.approval,{draftId:d,planId:p,hash:v.hash,expiresAt:v.expiresAt});
    assert.equal(r.state,'not-started');assert.equal(r.retryAllowed,false);
    assert.equal(f.sends(),0);assert.equal(f.probes(),0);
    const published=await f.service.apply(d,p,r.approval!.hash,async()=>access,f.signal);
    assert.equal(published.state,'accepted');
    assert.equal((await f.service.status(p,async()=>access)).approval,undefined);
    assert.equal(f.sends(),1);
  });
});
test('receipt withholds hash on stale or changed approval and all consumed or uncertain attempts',async()=>{
  for(const mode of ['text','gate','expiry','identity','legacy','claimed','unknown']){
    await fixture(async f=>{
      const v=await f.service.review(context,f.token,d,p);
      await f.service.approve(context,f.token,d,p,v.hash,v.csrf,'publish-once');
      if(mode==='text')f.change();
      if(mode==='gate')f.rotate();
      if(mode==='expiry')f.expire();
      if(mode==='identity')f.switchAccount();
      if(mode==='legacy'){
        const key=createHash('sha256').update(JSON.stringify(['video-post-once',identity.owner,descriptor.sha256])).digest('hex');
        await writeFile(join(f.root,key+'.post.jsonl'),'legacy\\n',{mode:0o600});
      }
      if(mode==='claimed'){
        const journal=await f.store.claim(await f.store.readGrant(p),'urn:li:video:fixture');
        await journal.close();
      }
      if(mode==='unknown'){
        f.ambiguous();
        assert.equal((await f.service.apply(d,p,v.hash,async()=>access,f.signal)).state,'unknown');
      }
      if(mode==='identity')await assert.rejects(f.service.status(p,async()=>access));
      else assert.equal((await f.service.status(p,async()=>access)).approval,undefined);
      assert.equal(f.sends(),mode==='unknown'?1:0);
      assert.equal(f.probes(),mode==='unknown'?1:0);
    });
  }
});
