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
  assert.match(s,/runuser -u ubuntu/);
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
