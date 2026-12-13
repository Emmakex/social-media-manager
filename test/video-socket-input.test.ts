// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createVideoSocketInputCandidate } from '../src/runtime/video-socket-input.ts';
const err=(code:string)=>Object.assign(Error('fixture'),{code});
test('accepted descriptor retries only transient reads and preserves bytes and EOF',async()=>{
  let calls=0;
  const a=createVideoSocketInputCandidate(new AbortController().signal,async b=>{
    calls++;
    if(calls===1)throw err('EAGAIN');
    if(calls===2){b.write('abc');return 3;}
    if(calls===3)throw err('EINTR');
    if(calls===4){b.write('def');return 3;}
    return 0;
  });
  const result:Buffer[]=[];
  for await(const b of a.input)result.push(Buffer.from(b));
  assert.equal(Buffer.concat(result).toString(),'abcdef');
  assert.deepEqual(a.diagnostics(),{transientReads:2,failureCode:'none'});
});
test('fatal read fails without replay; abort interrupts transient-read delay',async()=>{
  const a=createVideoSocketInputCandidate(new AbortController().signal,async()=>{throw err('ECONNRESET');});
  await assert.rejects(async()=>{for await(const _ of a.input){}});
  assert.equal(a.diagnostics().failureCode,'ECONNRESET');
  const c=new AbortController();
  const b=createVideoSocketInputCandidate(c.signal,async()=>{throw err('EAGAIN');});
  const timer=setTimeout(()=>c.abort(),25);
  try{await assert.rejects(async()=>{for await(const _ of b.input){}});}
  finally{clearTimeout(timer);}
  assert.ok(b.diagnostics().transientReads>0);
});
test('actual nonblocking Unix descriptor: fs stream rejects delayed data; adapter receives all bytes and preserves response side',{skip:process.platform!=='linux'},()=>{
  const moduleUrl=new URL('../src/runtime/video-socket-input.ts',import.meta.url).href;
  const block=Buffer.alloc(65536,37),hash=createHash('sha256');
  const total=149254193;
  for(let i=0;i<total;i+=block.length)hash.update(block.subarray(0,Math.min(block.length,total-i)));
  const expected=hash.digest('hex');
  const old="import {createReadStream} from 'node:fs'; const s=createReadStream('',{fd:0,autoClose:false});let n=0;s.on('data',b=>n+=b.length);s.on('error',e=>{console.error(JSON.stringify({code:e.code,n}));process.exitCode=9;});";
  const next="import {createHash} from 'node:crypto';import {createVideoSocketInputCandidate} from "+JSON.stringify(moduleUrl)+";const a=createVideoSocketInputCandidate(new AbortController().signal);let n=0;const h=createHash('sha256');for await(const b of a.input){n+=b.length;h.update(b);}process.stdout.write(JSON.stringify({n,sha:h.digest('hex'),retries:a.diagnostics().transientReads}));";
  const py=String.raw`
import json,socket,subprocess,sys,time
node,old,new,expected=sys.argv[1:]
def run(js,good):
    a,b=socket.socketpair()
    b.setblocking(False)
    if not good:a.sendall(b'\x25'*65536)
    p=subprocess.Popen([node,'--experimental-strip-types','--input-type=module','-e',js],stdin=b,stdout=b,stderr=subprocess.PIPE)
    b.close()
    a.settimeout(20)
    try:
        # Force an actual interval with no bytes available, not an all-buffered fixture.
        if not good:
            _,err=p.communicate(timeout=10)
            assert p.returncode==9 and json.loads(err)==dict(code='EAGAIN',n=65536), (p.returncode,err)
            return
        time.sleep(.25)
        total=149254193
        for i,pos in enumerate(range(0,total,65536)):
            a.sendall(b'\x25'*min(65536,total-pos))
            if i%16==0:time.sleep(.012)
        a.shutdown(socket.SHUT_WR)
        raw=b''
        while True:
            x=a.recv(4096)
            if not x:break
            raw+=x
            assert len(raw)<=4096
        _,err=p.communicate(timeout=10)
        assert p.returncode==0,err
        r=json.loads(raw)
        assert r['n']==149254193 and r['sha']==expected and r['retries']>0,r
    finally:
        a.close()
        if p.poll() is None:p.kill();p.wait()
run(old,False)
run(new,True)
print('NONBLOCKING_DESCRIPTOR_REGRESSION_OK')
`;
  const r=spawnSync('python3',['-c',py,process.execPath,old,next,expected],{encoding:'utf8',timeout:45000});
  assert.equal(r.status,0,r.stderr||String(r.error??''));
  assert.match(r.stdout,/NONBLOCKING_DESCRIPTOR_REGRESSION_OK/);
});
