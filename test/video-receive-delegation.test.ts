// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync,createHash } from 'node:crypto';
import { mkdtemp,mkdir,chmod,readFile,rm,readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { parseVideoReceiveTrust,signVideoReceiveGrantCandidate,verifySignedVideoReceiveGrant,openSignedVideoReceiveAuthorityCandidate } from '../src/runtime/video-receive-delegation.ts';
import { encodeDelegatedVideoIntakeHeaderCandidate,encodeVideoIntakeHeaderCandidate,readVideoIntakeFrameCandidate } from '../src/runtime/video-intake-frame.ts';
import { acceptDelegatedVideoIntakeCandidate } from '../src/runtime/video-delegated-intake.ts';
import { openVideoJobJournalCandidate } from '../src/runtime/video-job-journal.ts';
import { openVideoIntakeAdmissionsCandidate } from '../src/runtime/video-intake-admissions.ts';
const keys=generateKeyPairSync('ed25519');
const trust=parseVideoReceiveTrust({version:1,mode:'delegated-receive-only',epoch:'a'.repeat(64),publicKey:keys.publicKey.export({format:'der',type:'spki'}).toString('base64')});
const bytes=Buffer.alloc(64,7);bytes.writeUInt32BE(16);bytes.write('ftyp',4,'ascii');
const descriptor={sha256:createHash('sha256').update(bytes).digest('hex'),byteLength:bytes.length};
test('receive delegation binds exact descriptor, epoch, signature and 120 second lifetime',async()=>{
  const now=1000,g=signVideoReceiveGrantCandidate(trust,keys.privateKey,descriptor,now);
  assert.deepEqual(verifySignedVideoReceiveGrant(g,trust,now),g);
  for(const raw of [{...g,epoch:'b'.repeat(64)},{...g,approval:{...g.approval,byteLength:65}},
    {...g,approval:{...g.approval,purpose:'publish'}},{...g,signature:'0'.repeat(128)}])
    assert.throws(()=>verifySignedVideoReceiveGrant(raw,trust,now));
  assert.throws(()=>verifySignedVideoReceiveGrant(g,trust,g.approval.expiresAt));
  assert.throws(()=>signVideoReceiveGrantCandidate(trust,generateKeyPairSync('ed25519').privateKey,descriptor,now));
  let fingerprint='first';
  const a=await openSignedVideoReceiveAuthorityCandidate(g,async()=>({trust,fingerprint}),()=>now);
  await a.check();fingerprint='replaced';await assert.rejects(a.check());fingerprint='first';await assert.rejects(a.check());
  // Explicit legacy path cannot parse delegated headers.
  await assert.rejects(readVideoIntakeFrameCandidate(Readable.from([encodeDelegatedVideoIntakeHeaderCandidate(g,now),bytes])));
});
async function fixture(fn:(root:string)=>Promise<void>){
  const root=await mkdtemp(join(tmpdir(),'smm-delegated-rx-'));
  await chmod(root,0o700);await mkdir(join(root,'input'),{mode:0o700});
  const j=await openVideoJobJournalCandidate(root);j.close();
  try{await fn(root);}finally{await rm(root,{recursive:true,force:true});}
}
test('delegated broker verifies authority and consumes durable admission before accepting exact bytes',async()=>{
  await fixture(async root=>{
    const now=Date.now(),g=signVideoReceiveGrantCandidate(trust,keys.privateKey,descriptor,now);
    const deps={root,checkStorage:async()=>{},readTrust:async()=>({trust,fingerprint:'fixture'}),signal:new AbortController().signal};
    const run=(header:Buffer,body=bytes)=>acceptDelegatedVideoIntakeCandidate({...deps,input:Readable.from([header,body])});
    const legacy=encodeVideoIntakeHeaderCandidate({version:1,operation:'receive',...descriptor});
    await assert.rejects(run(legacy));assert.deepEqual(await readdir(join(root,'input')),[]);
    const wrong=signVideoReceiveGrantCandidate({...trust,epoch:'b'.repeat(64)},keys.privateKey,descriptor,now);
    await assert.rejects(run(encodeDelegatedVideoIntakeHeaderCandidate(wrong,now)));assert.deepEqual(await readdir(join(root,'input')),[]);
    const header=encodeDelegatedVideoIntakeHeaderCandidate(g,now);
    assert.deepEqual(await run(header),{version:1,state:'queued',decoderVerified:false,publicationEnabled:false});
    assert.deepEqual(await readFile(join(root,'input/source.mp4')),bytes);
    await assert.rejects(run(header));
    const a=await openVideoIntakeAdmissionsCandidate(root);
    try{assert.throws(()=>a.consume(g.approval));}finally{a.close();}
  });
});
test('a different original does not queue and retains conservative recovery marker',async()=>{
  await fixture(async root=>{
    const now=Date.now(),g=signVideoReceiveGrantCandidate(trust,keys.privateKey,descriptor,now),altered=Buffer.from(bytes);altered[63]^=1;
    await assert.rejects(acceptDelegatedVideoIntakeCandidate({root,input:Readable.from([encodeDelegatedVideoIntakeHeaderCandidate(g,now),altered]),
      checkStorage:async()=>{},readTrust:async()=>({trust,fingerprint:'fixture'}),signal:new AbortController().signal}));
    assert.ok((await readdir(root)).includes('video-intake-pending'));
    const j=await openVideoJobJournalCandidate(root,Date.now,true);try{assert.equal(j.status().state,'idle');}finally{j.close();}
  });
});
