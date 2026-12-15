// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline source regression only; kernel rehearsal runs on dedicated OVH lab.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,mkdtempSync,writeFileSync,truncateSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const script=fileURLToPath(new URL('../scripts/smm-video-quota-smoke.sh',import.meta.url));
test('quota rehearsal syntax, fixed bounded lab and guarded cleanup',{skip:process.platform==='win32'},()=>{
  const r=spawnSync('bash',['-n',script],{encoding:'utf8',timeout:5000});
  assert.equal(r.status,0,r.stderr);
  const s=readFileSync(script,'utf8');
  assert.ok(s.includes('fallocate -l 201326592'));
  assert.ok(s.includes('nodiscard,lazy_itable_init=0,lazy_journal_init=0'));
  assert.ok(s.includes('mount -t ext4 -o nodev,nosuid,noexec "$loop" "$lab/volume"'));
  assert.ok(s.includes('/usr/bin/flock -n -E 75 "$lab/broker.lock"'));
  assert.ok(s.indexOf('sudo umount -- "$lab/volume"')<s.indexOf('sudo rm -rf -- "$lab"'));
  assert.ok(!s.includes('systemctl start'));
  assert.ok(s.includes('VIDEO_QUOTA_PRODUCTION_JOURNAL_UNCHANGED'));
});

test('fixed 192 MiB ext4 geometry leaves over 170 MiB free before mounting',{skip:process.platform!=='linux'},t=>{
  const mkfs='/usr/sbin/mkfs.ext4',dump='/usr/sbin/dumpe2fs';
  const check=spawnSync(mkfs,['-V'],{encoding:'utf8',timeout:5000});
  if(check.error&&(check.error as NodeJS.ErrnoException).code==='ENOENT'){t.skip('e2fsprogs unavailable');return;}
  assert.ifError(check.error);
  const dir=mkdtempSync(join(tmpdir(),'smm-quota-geometry-'));
  try{
    const image=join(dir,'capacity.ext4');
    writeFileSync(image,'',{mode:0o600});truncateSync(image,201326592);
    const r=spawnSync(mkfs,['-q','-F','-b','4096','-N','1024','-J','size=8','-m','0','-E','nodiscard,lazy_itable_init=0,lazy_journal_init=0',image],{encoding:'utf8',timeout:20000});
    assert.equal(r.status,0,r.stderr);
    const d=spawnSync(dump,['-h',image],{encoding:'utf8',timeout:5000,env:{...process.env,LC_ALL:'C'}});
    assert.equal(d.status,0,d.stderr);
    const field=(key:string)=>{
      const m=d.stdout.split('\n').find(x=>x.startsWith(key+':'));
      assert.ok(m,key);
      const value=m.slice(key.length+1).trim();assert.match(value,/^\d+$/);return BigInt(value);
    };
    assert.equal(field('Block size'),4096n);
    assert.equal(field('Block count')*field('Block size'),201326592n);
    assert.equal(field('Reserved block count'),0n);
    assert.ok(field('Free blocks')*field('Block size')>170n*1024n*1024n);
  }finally{rmSync(dir,{recursive:true,force:true});}
});
