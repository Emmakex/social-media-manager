// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
test('diagnostic upgrade scripts pin source and leave receive authority closed',{skip:process.platform==='win32'},()=>{
  for(const name of ['worker','gateway']){
    const p=new URL('../scripts/smm-video-diagnostics-'+name+'-upgrade.sh',import.meta.url);
    const r=spawnSync('bash',['-n',p.pathname],{encoding:'utf8'});assert.equal(r.status,0,r.stderr);
    const s=readFileSync(p,'utf8');
    assert.ok(s.includes('e1743135d515e4435d5ec2bccee676bb1754d23c'));
    assert.ok(s.includes('ad677648dd5ba6b9dd3b4c1b97978980812fbbd0'));
    assert.ok(s.includes('NO_REAL_VIDEO_TRANSFER'));
    assert.ok(!s.includes('systemctl start smm-video-intake.socket'));
    assert.ok(!s.includes('systemctl enable smm-video-intake.socket'));
  }
});

test('gateway diagnostics upgrade checks exact live intake revision, sorted manifest and PID-specific rollback name',()=>{
  const s=readFileSync(new URL('../scripts/smm-video-diagnostics-gateway-upgrade.sh',import.meta.url),'utf8');
  assert.match(s,/^old=ad677648dd5ba6b9dd3b4c1b97978980812fbbd0$/m);
  assert.match(s,/^new=e1743135d515e4435d5ec2bccee676bb1754d23c$/m);
  const manifest=s.match(/<<'SOURCE_DIFF'\n([\s\S]*?)\nSOURCE_DIFF/)?.[1].split('\n');
  assert.deepEqual(manifest,[
    'A\tsrc/runtime/video-dispatch-once.ts',
    'M\tsrc/providers/chatgpt-video-download.ts',
    'M\tsrc/runtime/video-intake-frame.ts',
    'M\tsrc/runtime/video-intake-handler.ts',
    'M\tsrc/runtime/video-intake-service.ts',
    'M\tsrc/runtime/video-intake-socket.ts',
    'M\tsrc/service/video-intake-executor.ts'
  ]);
  assert.ok(s.includes('unit="smm-video-diagnostics-rollback-$(date +%s)-$$"'));
  assert.ok(s.includes('[[ "${argv[5]}" == --multimedia-video-intake ]]'));
});
