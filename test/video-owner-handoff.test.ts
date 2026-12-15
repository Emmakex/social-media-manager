// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync,mkdtempSync,mkdirSync,copyFileSync,writeFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join,dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
test('local handoff copies exact bounded bytes and rejects digest, symlink and size mismatch',{skip:process.platform!=='linux'},()=>{
  const helper=fileURLToPath(new URL('../scripts/smm-video-owner-handoff.py',import.meta.url));
  const py=String.raw`
import hashlib,os,runpy,sys,tempfile
from pathlib import Path
m=runpy.run_path(sys.argv[1])
copy=m['copy_exact']
with tempfile.TemporaryDirectory() as name:
    p=Path(name)
    src=p/'source'
    b=b'local synthetic fixture'*10000
    src.write_bytes(b);src.chmod(0o444)
    digest=hashlib.sha256(b).hexdigest()
    assert copy(src,p/'copy',os.getuid(),0o444,len(b),160*1024*1024,digest)==digest
    assert (p/'copy').read_bytes()==b and src.read_bytes()==b
    for target,source,size,expected in [
        ('bad-hash',src,len(b),'a'*64),('bad-size',src,len(b)-1,digest),
        ('bad-link',p/'link',len(b),digest)]:
        if target=='bad-link':source.symlink_to(src)
        try:copy(source,p/target,os.getuid(),0o444,size,160*1024*1024,expected)
        except (RuntimeError,OSError):pass
        else:raise AssertionError('unsafe copy accepted')
print('VIDEO_HANDOFF_COPY_TEST_OK')
`;
  const r=spawnSync('python3',['-I','-B','-c',py,helper],{encoding:'utf8',timeout:10000});
  assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/VIDEO_HANDOFF_COPY_TEST_OK/);
});
test('review wrapper syntax, pinned local source and owner boundary', {skip:process.platform==='win32'},()=>{
  const path=fileURLToPath(new URL('../scripts/smm-video-owner-upload-once.sh',import.meta.url));
  const r=spawnSync('bash',['-n',path],{encoding:'utf8'});
  assert.equal(r.status,0,r.stderr);
  const s=readFileSync(path,'utf8');
  assert.match(s,/review-only/);
  assert.match(s,/runuser --pty -u ubuntu/);
  assert.match(s,/flock -n -E 75/);
  assert.match(s,/149254193/);
  assert.match(s,/NO_PUBLICATION/);
  assert.doesNotMatch(s,/systemctl start smm-video-(?:intake|decoder)\.socket/);
});

test('exact deployed module closure loads without credentials or network',()=>{
  const repo=fileURLToPath(new URL('../',import.meta.url));
  const script=readFileSync(join(repo,'scripts/smm-video-owner-upload-once.sh'),'utf8');
  const list=script.match(/for p in (src\/runtime\/video-owner-upload-cli\.ts[\s\S]*?); do/);
  assert.ok(list);
  const paths=list[1].replace(/\\\n/g,' ').trim().split(/\s+/);
  const root=mkdtempSync(join(tmpdir(),'smm-owner-closure-'));
  try{
    writeFileSync(join(root,'package.json'),'{"type":"module"}');
    for(const p of paths){
      mkdirSync(dirname(join(root,p)),{recursive:true});
      copyFileSync(join(repo,p),join(root,p));
    }
    const url=pathToFileURL(join(root,'src/runtime/video-owner-upload.ts')).href;
    const source='const m=await import('+JSON.stringify(url)+');if(typeof m.prepareOwnerVideoUploadCandidate!=="function"||typeof m.runOwnerVideoUploadCandidate!=="function")throw Error("missing exports");console.log("VIDEO_OWNER_MODULE_CLOSURE_OK")';
    const r=spawnSync(process.execPath,['--experimental-strip-types','--input-type=module','-e',source],{encoding:'utf8',timeout:15000});
    assert.equal(r.status,0,r.stderr);
    assert.match(r.stdout,/VIDEO_OWNER_MODULE_CLOSURE_OK/);
  }finally{rmSync(root,{recursive:true,force:true});}
});

test('operator approval survives a real controlling terminal and foreground timeout',{skip:process.platform!=='linux'},()=>{
  const script=readFileSync(fileURLToPath(new URL('../scripts/smm-video-owner-upload-once.sh',import.meta.url)),'utf8');
  assert.match(script,/\/usr\/bin\/timeout --foreground --signal=TERM --kill-after=5s 930s/);
  const py=String.raw`
import os,pty,select,shlex,signal,sys,time,pwd,subprocess,tempfile
node=sys.argv[1]
js="import {createInterface} from 'node:readline/promises'; console.log('REVIEW_FIXTURE'); const r=createInterface({input:process.stdin,output:process.stdout}); const answer=await r.question('APPROVAL_FIXTURE: '); r.close(); if(answer!=='APPROVE FIXTURE')process.exit(9); console.log('APPROVAL_READ_OK');"
lockdir=tempfile.TemporaryDirectory()
args=['/usr/bin/timeout','--foreground','--signal=TERM','--kill-after=1s','4s',node,'--input-type=module','-e',js]
# Exercise the nested operator chain when noninteractive sudo is available.
# Otherwise the same real controlling-terminal test still runs unprivileged.
if os.path.exists('/usr/bin/sudo') and subprocess.run(['/usr/bin/sudo','-n','true'],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode==0:
    user=pwd.getpwuid(os.getuid()).pw_name
    args=['/usr/bin/sudo','-n','/usr/bin/flock','-n',os.path.join(lockdir.name,'broker.lock'),'/usr/sbin/runuser','--pty','-u',user,'--']+args
pid,fd=pty.fork()
if pid==0:
    command=shlex.join(args)
    os.execl('/bin/bash','bash','-c',command+'; rc=$?; echo FINISHED:$rc; exit "$rc"')
out=b''; sent=False
try:
    end=time.monotonic()+7
    while time.monotonic()<end:
        if not select.select([fd],[],[],.1)[0]:continue
        try:b=os.read(fd,4096)
        except OSError:break
        if not b:break
        out+=b
        if b'APPROVAL_FIXTURE:' in out and not sent:
            os.write(fd,b'APPROVE FIXTURE\n');sent=True
        if b'FINISHED:' in out:break
    assert sent and b'APPROVAL_READ_OK' in out and b'FINISHED:0' in out,repr(out)
    print('VIDEO_OWNER_PTY_APPROVAL_OK')
finally:
    try:os.kill(pid,signal.SIGKILL)
    except ProcessLookupError:pass
    os.waitpid(pid,0);os.close(fd);lockdir.cleanup()
`;
  const r=spawnSync('python3',['-I','-B','-c',py,process.execPath],{encoding:'utf8',timeout:12000});
  assert.equal(r.status,0,r.stderr);
  assert.match(r.stdout,/VIDEO_OWNER_PTY_APPROVAL_OK/);
});
