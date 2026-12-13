// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,realpath,mkdir,open,chmod,rm,writeFile,readFile,readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { openVideoJobJournalCandidate } from '../src/runtime/video-job-journal.ts';
import { inspectValidatedVideoRangesCandidate,readValidatedVideoPreviewRangeCandidate } from '../src/runtime/video-validated-ranges.ts';
import { createVideoUploadSequenceCandidate,createBrokerVideoUploadSequenceCandidate,videoUploadReviewHashCandidate } from '../src/providers/linkedin-video-upload-sequence.ts';
import { claimVideoUploadAttemptCandidate } from '../src/runtime/video-upload-attempt-journal.ts';
import { createVideoUploadHttpsPolicy } from '../src/providers/linkedin-video-upload-https.ts';
import { prepareVideoInitializeCandidate } from '../src/providers/linkedin-rest-video-contract.ts';
const now=()=>2000;
const partSize=4*1024*1024;
async function fixture(length:number,validated:boolean,fn:(root:string,identity:{sha256:string;byteLength:number},init:unknown)=>Promise<void>){
  const root=await mkdtemp(join(await realpath(tmpdir()),'smm-vrange-'));
  try{
    await mkdir(join(root,'input'),{mode:0o700});
    const path=join(root,'input/source.mp4');
    const f=await open(path,'wx',0o600);const h=createHash('sha256');
    try{
      for(let pos=0;pos<length;pos+=65536){
        const b=Buffer.alloc(Math.min(65536,length-pos),Math.floor(pos/65536)%251);
        await f.writeFile(b);h.update(b);
      }
    }finally{await f.close();}
    await chmod(path,0o444);
    const identity={sha256:h.digest('hex'),byteLength:length};
    const j=await openVideoJobJournalCandidate(root,now);
    try{
      const q=j.submit(identity.sha256,length);
      if(validated){const claim=j.claim(q.jobId);j.complete(q.jobId,claim.claimToken,{
        version:1,jobId:q.jobId,...identity,decoderVerified:true,publicationEnabled:false,
        width:1080,height:1920,duration:243,fps:24,videoCodec:'h264',audioCodec:'aac',channels:2,sampleRate:48000
      });}
    }finally{j.close();}
    const parts=[];
    for(let start=0;start<length;start+=partSize)parts.push({firstByte:start,lastByte:Math.min(length,start+partSize)-1,
      uploadUrl:'https://www.linkedin.com/dms-uploads/synthetic/uploadedVideo/'+parts.length+'?fixture=1'});
    const init={value:{video:'urn:li:video:synthetic',uploadUrlsExpireAt:100000,uploadToken:'',uploadInstructions:parts}};
    await fn(root,identity,init);
  }finally{await rm(root,{recursive:true,force:true});}
}
test('exact 149 MB validated file yields ordered bounded ranges and original aggregate digest without journal mutation',async()=>{
  await fixture(149254193,true,async(root,identity,init)=>{
    const before=await readFile(join(root,'video-jobs.sqlite'));
    let offset=0,index=0;const h=createHash('sha256');
    const r=await inspectValidatedVideoRangesCandidate(root,identity,init,async p=>{
      assert.equal(p.index,index++);assert.equal(p.firstByte,offset);
      assert.equal(p.lastByte,p.firstByte+p.bytes.length-1);
      assert.ok(p.bytes.length<=partSize);
      assert.equal(p.sha256,createHash('sha256').update(p.bytes).digest('hex'));
      offset+=p.bytes.length;h.update(p.bytes);
    },now);
    assert.deepEqual(r,{byteLength:149254193,parts:36,digestVerified:true,contractOnly:true,publicationEnabled:false});
    assert.equal(offset,identity.byteLength);assert.equal(h.digest('hex'),identity.sha256);
    assert.deepEqual(await readFile(join(root,'video-jobs.sqlite')),before);
  });
});
test('reject unvalidated job, wrong digest, recovery marker and source change before more ranges',async()=>{
  await fixture(100,true,async(root,identity,init)=>{
    let calls=0;
    await assert.rejects(inspectValidatedVideoRangesCandidate(root,{...identity,sha256:'a'.repeat(64)},init,async()=>{calls++;},now));
    await writeFile(join(root,'video-intake-pending'),'');
    await assert.rejects(inspectValidatedVideoRangesCandidate(root,identity,init,async()=>{calls++;},now));
    assert.equal(calls,0);
  });
  await fixture(100,false,async(root,identity,init)=>{
    await assert.rejects(inspectValidatedVideoRangesCandidate(root,identity,init,async()=>{throw Error('must not consume');},now));
  });
  await fixture(partSize+100,true,async(root,identity,init)=>{
    let calls=0;
    await assert.rejects(inspectValidatedVideoRangesCandidate(root,identity,init,async()=>{
      calls++;
      await chmod(join(root,'input/source.mp4'),0o600);
    },now));
    assert.equal(calls,1);
  });
});

test('multipart sequence binds approval, checkpoints each send, finalizes ordered ETags and never posts',async()=>{
  await fixture(partSize+100,true,async(root,identity,init)=>{
    const plan={...identity,owner:'urn:li:person:fixture',expiresAt:50000};
    const approved=videoUploadReviewHashCandidate(plan);
    const stages:string[]=[],methods:string[]=[];
    const aggregate=createHash('sha256');let part=0;
    const seq=createVideoUploadSequenceCandidate(root,plan,approved,{
      now,authorize:async()=>{},checkpoint:async e=>{stages.push(e.stage);},
      exchange:async r=>{
        methods.push(r.method);
        assert.ok(!r.url.includes('/rest/posts'));
        if(r.url.endsWith('action=initializeUpload')){
          assert.equal(stages.at(-1),'initialize-started');
          return {status:200,redirected:false,body:init};
        }
        if(r.method==='PUT'){
          assert.equal(stages.at(-1),'part-started');
          assert.ok(Buffer.isBuffer(r.body));
          aggregate.update(r.body);
          return {status:200,redirected:false,body:null,etag:'"part-'+part+++'"'};
        }
        if(r.url.endsWith('action=finalizeUpload')){
          assert.equal(stages.at(-1),'finalize-started');
          assert.equal(aggregate.digest('hex'),identity.sha256);
          assert.deepEqual(JSON.parse(String(r.body)).finalizeUploadRequest.uploadedPartIds,['part-0','part-1']);
          return {status:200,redirected:false,body:null};
        }
        assert.equal(stages.at(-1),'availability-started');
        return {status:200,redirected:false,body:{id:'urn:li:video:synthetic',owner:plan.owner,status:'AVAILABLE'}};
      }
    });
    const result=await seq.run();
    assert.equal(result.state,'available');assert.equal(result.publicationEnabled,false);
    assert.deepEqual(methods,['POST','PUT','PUT','POST','GET']);
    assert.deepEqual(stages,['initialize-started','initialized','part-started','part-accepted','part-started','part-accepted','finalize-started','finalized','availability-started','available']);
    await assert.rejects(seq.run());
  });
});
test('failed or ambiguous part response is never retried, checkpoint rejection prevents network call',async()=>{
  await fixture(100,true,async(root,identity,init)=>{
    const plan={...identity,owner:'urn:li:person:fixture',expiresAt:50000};
    const approved=videoUploadReviewHashCandidate(plan);
    const stages:string[]=[];let calls=0;
    const seq=createVideoUploadSequenceCandidate(root,plan,approved,{
      now,authorize:async()=>{},checkpoint:async e=>{stages.push(e.stage);},
      exchange:async()=>{if(++calls===1)return {status:200,redirected:false,body:init};throw Error('lost response');}
    });
    await assert.rejects(seq.run());await assert.rejects(seq.run());
    assert.equal(calls,2);assert.deepEqual(stages,['initialize-started','initialized','part-started','stopped']);
    const blocked=createVideoUploadSequenceCandidate(root,plan,approved,{
      now,authorize:async()=>{},checkpoint:async()=>{throw Error('disk unavailable');},
      exchange:async()=>{calls++;throw Error('must not send');}
    });
    await assert.rejects(blocked.run());assert.equal(calls,2);
  });
});

test('exclusive durable upload claim survives close and rejects replay under a different approval',async()=>{
  await fixture(100,true,async(root,identity,init)=>{
    const dir=join(root,'upload-journal');await mkdir(dir,{mode:0o700});
    const plan={...identity,owner:'urn:li:person:fixture',expiresAt:50000};
    const planHash=videoUploadReviewHashCandidate(plan);
    const journal=await claimVideoUploadAttemptCandidate(dir,{...identity,owner:plan.owner,planHash},now);
    try{
      const seq=createVideoUploadSequenceCandidate(root,plan,planHash,{
        now,authorize:async()=>{},checkpoint:journal.checkpoint,
        exchange:async r=>{
          if(r.url.endsWith('action=initializeUpload'))return {status:200,redirected:false,body:init};
          if(r.method==='PUT')return {status:200,redirected:false,body:null,etag:'"part-one"'};
          if(r.url.endsWith('action=finalizeUpload'))return {status:204,redirected:false,body:null};
          return {status:200,redirected:false,body:{id:'urn:li:video:synthetic',owner:plan.owner,status:'PROCESSING'}};
        }
      });
      assert.equal((await seq.run()).state,'processing');
    }finally{await journal.close();}
    const names=await readdir(dir);assert.equal(names.length,1);
    const raw=await readFile(join(dir,names[0]),'utf8');
    assert.ok(!raw.includes('dms-uploads'));
    const stages=raw.trim().split('\n').map(l=>JSON.parse(l).data.stage);
    assert.deepEqual(stages,['claimed','initialize-started','initialized','part-started','part-accepted','finalize-started','finalized','availability-started','pending']);
    await assert.rejects(claimVideoUploadAttemptCandidate(dir,{...identity,owner:plan.owner,planHash:'b'.repeat(64)},now));
  });
});

test('upload HTTPS policy binds provider capability order and isolates bearer from signed PUTs',async()=>{
  await fixture(partSize+100,true,async(root,identity,init)=>{
    const plan={...identity,owner:'urn:li:person:fixture',expiresAt:50000};
    const token='synthetic-token';
    const calls:string[]=[];let i=0;
    const raw=(status:number,body:unknown=null,etag:string|null=null)=>({status,
      body:body===null?Buffer.alloc(0):Buffer.from(JSON.stringify(body)),contentType:body===null?null:'application/json',etag});
    const transport=createVideoUploadHttpsPolicy(plan,token,async r=>{
      calls.push(r.method);
      assert.ok(r.signal instanceof AbortSignal);
      if(r.method==='PUT'){
        assert.equal(r.headers.authorization,undefined);
        assert.equal(r.headers['linkedin-version'],undefined);
        assert.equal(r.headers['content-type'],'application/octet-stream');
        assert.equal(r.body.length,i===0?partSize:100);
        return raw(200,null,'"part-'+i+++'"');
      }
      assert.equal(r.headers.authorization,'Bearer '+token);
      if(r.url.endsWith('action=initializeUpload'))return raw(200,init);
      if(r.url.endsWith('action=finalizeUpload')){
        assert.deepEqual(JSON.parse(r.body.toString()).finalizeUploadRequest.uploadedPartIds,['part-0','part-1']);
        return raw(204);
      }
      assert.equal(r.url,'https://api.linkedin.com/rest/videos/urn%3Ali%3Avideo%3Asynthetic');
      return raw(200,{id:'urn:li:video:synthetic',owner:plan.owner,status:'AVAILABLE'});
    },now);
    const seq=createVideoUploadSequenceCandidate(root,plan,videoUploadReviewHashCandidate(plan),{
      now,exchange:transport,checkpoint:async()=>{},authorize:async()=>{}
    });
    assert.equal((await seq.run()).state,'available');
    assert.deepEqual(calls,['POST','PUT','PUT','POST','GET']);
    await assert.rejects(transport(prepareVideoInitializeCandidate(plan.owner,plan.byteLength,'large-offline')));
    assert.equal(calls.length,5);
  });
});
test('wrong endpoint, redirect and unvalidated source fail before further provider operations',async()=>{
  await fixture(100,true,async(_root,identity,init)=>{
    const plan={...identity,owner:'urn:li:person:fixture',expiresAt:50000};
    const first=prepareVideoInitializeCandidate(plan.owner,plan.byteLength,'large-offline');
    let calls=0;
    const transport=createVideoUploadHttpsPolicy(plan,'synthetic-token',async()=>{
      calls++;return {status:200,body:Buffer.from(JSON.stringify(init)),contentType:'application/json',etag:null};
    },now);
    await transport(first);
    await assert.rejects(transport({url:'https://example.com/other',method:'PUT',body:Buffer.alloc(100),headers:{'content-type':'application/octet-stream'}}));
    await assert.rejects(transport(first));assert.equal(calls,1);
    const redirect=createVideoUploadHttpsPolicy(plan,'synthetic-token',async()=>{
      calls++;return {status:307,body:Buffer.alloc(0),contentType:null,etag:null};
    },now);
    await assert.rejects(redirect(first));await assert.rejects(redirect(first));assert.equal(calls,2);
  });
  await fixture(100,false,async(root,identity)=>{
    const plan={...identity,owner:'urn:li:person:fixture',expiresAt:50000};
    let calls=0;
    const seq=createVideoUploadSequenceCandidate(root,plan,videoUploadReviewHashCandidate(plan),{
      now,checkpoint:async()=>{},authorize:async()=>{},exchange:async()=>{calls++;throw Error('must not send');}
    });
    await assert.rejects(seq.run());assert.equal(calls,0);
  });
});

test('private preview returns only exact bounded bytes from the validated original',async()=>{
  await fixture(131100,true,async(root,identity)=>{
    const before=await readFile(join(root,'video-jobs.sqlite'));
    const bytes=await readValidatedVideoPreviewRangeCandidate(root,identity,65530,65542,now);
    assert.deepEqual(bytes,Buffer.concat([Buffer.alloc(6),Buffer.alloc(7,1)]));
    await assert.rejects(readValidatedVideoPreviewRangeCandidate(root,identity,0,identity.byteLength,now));
    await assert.rejects(readValidatedVideoPreviewRangeCandidate(root,{...identity,sha256:'f'.repeat(64)},0,15,now));
    const signal=AbortSignal.abort();
    await assert.rejects(readValidatedVideoPreviewRangeCandidate(root,identity,0,15,now,signal));
    assert.deepEqual(await readFile(join(root,'video-jobs.sqlite')),before);
  });
  await fixture(100,false,async(root,identity)=>{
    await assert.rejects(readValidatedVideoPreviewRangeCandidate(root,identity,0,15,now));
  });
});

test('broker-backed upload streams exact validated ranges through the existing durable attempt journal, no handoff',async()=>{
  await fixture(partSize+100,true,async(root,identity,init)=>{
    const dir=join(root,'upload-journal');await mkdir(dir,{mode:0o700});
    const plan={...identity,owner:'urn:li:person:fixture',expiresAt:50000},planHash=videoUploadReviewHashCandidate(plan);
    const journal=await claimVideoUploadAttemptCandidate(dir,{...identity,owner:plan.owner,planHash},now);
    const ranges:number[][]=[],methods:string[]=[],aggregate=createHash('sha256');let i=0;
    try{
      const seq=createBrokerVideoUploadSequenceCandidate(async(d,first,last,s)=>{
        assert.deepEqual(d,identity);ranges.push([first,last]);return readValidatedVideoPreviewRangeCandidate(root,d,first,last,now,s);
      },plan,planHash,{now,authorize:async()=>{},checkpoint:journal.checkpoint,
        exchange:async r=>{
          methods.push(r.method);assert.ok(!r.url.includes('/rest/posts'));
          if(r.url.endsWith('action=initializeUpload'))return {status:200,redirected:false,body:init};
          if(r.method==='PUT'){assert.ok(Buffer.isBuffer(r.body));aggregate.update(r.body);return {status:200,redirected:false,body:null,etag:'part-'+i++};}
          if(r.url.endsWith('action=finalizeUpload')){assert.equal(aggregate.digest('hex'),identity.sha256);return {status:204,redirected:false,body:null};}
          return {status:200,redirected:false,body:{id:'urn:li:video:synthetic',owner:plan.owner,status:'AVAILABLE'}};
        }});
      assert.equal((await seq.run()).state,'available');await assert.rejects(seq.run());
      assert.deepEqual(methods,['POST','PUT','PUT','POST','GET']);
      assert.deepEqual(ranges,[[0,15],[0,partSize-1],[partSize,partSize+99],[0,15]]);
    }finally{await journal.close();}
    await assert.rejects(claimVideoUploadAttemptCandidate(dir,{...identity,owner:plan.owner,planHash},now));
  });
});
test('broker upload rejects wrong source, revoked authorization and corrupt aggregate before finalize, without retry',async()=>{
  await fixture(100,true,async(root,identity,init)=>{
    const plan={...identity,owner:'urn:li:person:fixture',expiresAt:50000},planHash=videoUploadReviewHashCandidate(plan);
    for(const mode of ['unavailable','revoked','corrupt']){
      let calls=0,reads=0,revoked=false;
      const stages:string[]=[];
      const seq=createBrokerVideoUploadSequenceCandidate(async(d,first,last,s)=>{
        reads++;
        if(mode==='unavailable')throw Error('broker denied');
        const b=await readValidatedVideoPreviewRangeCandidate(root,d,first,last,now,s);
        if(mode==='revoked'&&reads===2)revoked=true;
        if(mode==='corrupt'&&reads===2)b[0]^=1;
        return b;
      },plan,planHash,{now,authorize:async()=>{if(revoked)throw Error('revoked');},checkpoint:async e=>{stages.push(e.stage);},
        exchange:async r=>{
          calls++;
          if(r.url.endsWith('action=initializeUpload'))return {status:200,redirected:false,body:init};
          if(r.method==='PUT')return {status:200,redirected:false,body:null,etag:'part-0'};
          throw Error('unexpected finalize or post');
        }});
      await assert.rejects(seq.run());await assert.rejects(seq.run());
      assert.equal(calls,mode==='unavailable'?0:mode==='revoked'?1:2);
      assert.ok(!stages.includes('finalize-started'));assert.equal(stages.at(-1),'stopped');
    }
  });
});
