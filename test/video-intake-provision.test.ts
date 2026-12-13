// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const read=(p:string)=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('permanent intake stage is disabled and probes actual writer sandbox',{skip:process.platform==='win32'},()=>{
  const script=new URL('../scripts/smm-video-intake-provision.sh',import.meta.url);
  assert.equal(spawnSync('bash',['-n',script.pathname],{encoding:'utf8'}).status,0);
  const s=read('scripts/smm-video-intake-provision.sh');
  for(const marker of ['VIDEO_INTAKE_STAGE_RECOVERY_REQUIRED','VIDEO_INTAKE_WRITER_NAMESPACE_OK','NO_APPROVAL_PROVISIONED','VIDEO_INTAKE_SERVICE_STAGED_DISABLED'])assert.ok(s.includes(marker),marker);
  assert.ok(!s.includes('systemctl start "$socket"'));
  assert.ok(!s.includes('systemctl enable'));
  const unit=read('deploy/video/smm-video-intake@.service');
  for(const marker of ['User=smm-video-broker','RequiresMountsFor=/var/lib/smm-video-broker/input','PrivateNetwork=yes','ExecStart=/usr/bin/flock','ProtectSystem=strict','RuntimeMaxSec=125s'])assert.ok(unit.includes(marker),marker);
  const worker=read('src/runtime/video-intake-service.ts');
  assert.ok(worker.indexOf('grant.consume(ledger)')<worker.indexOf('fd.pipe(input)'));
  assert.ok(worker.includes('acceptInstalledVideoIntakeCandidate(input,approved,grant.check'));
  assert.ok(!worker.includes('requestSystemdVideoDecoderCandidate'));
});
