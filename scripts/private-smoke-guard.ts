// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Explicit local synthetic smoke-test mode; not a production ingress.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { lstatSync, realpathSync } from 'node:fs';
import { readStagingConfig } from '../src/runtime/staging-config.ts';

export async function assertSyntheticSmokeEnvironment(){
  const lab=process.env.LAB_DIR;
  if(!lab)throw Error('missing lab directory');
  if(process.env.GITHUB_ACTIONS==='true'&&process.env.RUNNER_ENVIRONMENT==='github-hosted')return lab;
  if(process.env.SMM_PRIVATE_SMOKE!=='1'||process.getuid?.()===0||
     lab!==join(homedir(),'.smm-private-staging'))throw Error('private smoke mode required');
  const dir=lstatSync(lab);
  if(!dir.isDirectory()||dir.uid!==process.getuid?.()||(dir.mode&0o077)!==0||realpathSync(lab)!==lab)
    throw Error('unsafe private directory');
  for(const name of ['private.json','tls.crt','tls.key','staging.json']){
    const f=lstatSync(join(lab,name));
    if(!f.isFile()||f.uid!==process.getuid?.())throw Error('unsafe private file');
    if((name==='private.json'||name==='staging.json')&&(f.mode&0o077)!==0)throw Error('unsafe credential file');
  }
  const c=await readStagingConfig(join(lab,'staging.json'));
  if(c.resource!=='https://social.example.test/mcp'||c.issuer!=='https://localhost:18443/realms/smm-lab'||
     c.endpoint!==c.issuer+'/protocol/openid-connect/token/introspect'||c.database!=='smm_staging_ci'||
     c.actorId!=='synthetic-owner'||c.workspaceId!=='synthetic-workspace'||c.port!==18080||
     !/^mongodb:\/\/smmci:[a-f0-9]{64}@127\.0\.0\.1:27018\/smm_staging_ci$/.test(c.mongoUri))
    throw Error('only the provisioned synthetic staging fixture is permitted');
  return lab;
}
