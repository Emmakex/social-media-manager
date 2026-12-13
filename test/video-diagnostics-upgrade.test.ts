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
