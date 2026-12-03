// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Startup guard for the private synthetic service only.
import { readFileSync } from 'node:fs';
import { X509Certificate } from 'node:crypto';
import { join } from 'node:path';
import { assertSyntheticSmokeEnvironment } from './private-smoke-guard.ts';

try {
  if(process.env.GITHUB_ACTIONS!==undefined||process.env.RUNNER_ENVIRONMENT!==undefined)
    throw Error('host service only');
  const lab=await assertSyntheticSmokeEnvironment();
  const certificate=new X509Certificate(readFileSync(join(lab,'tls.crt')));
  if(!certificate.checkHost('localhost')||Date.parse(certificate.validFrom)>Date.now()||
     Date.parse(certificate.validTo)<Date.now()+600000)throw Error('local certificate invalid or expiring');
}catch{
  console.error('Private staging guard failed; inspect local fixture and certificate privately.');
  process.exitCode=1;
}
