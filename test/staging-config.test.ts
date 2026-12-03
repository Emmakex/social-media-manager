// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, chmod, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseStagingConfig, readStagingConfig } from '../src/runtime/staging-config.ts';
const config={resource:'https://social.example.test/mcp',issuer:'https://issuer.example.test/realms/staging',endpoint:'https://issuer.example.test/realms/staging/token/introspect',clientId:'https://social.example.test/mcp',clientSecret:'synthetic-secret',subject:'subject',actorId:'actor',workspaceId:'workspace',mongoUri:'mongodb://synthetic:synthetic@127.0.0.1:27018/smm_staging_test',database:'smm_staging_test',port:18080};
test('staging config requires dedicated database, loopback and exact resource',()=>{
  assert.equal(parseStagingConfig(config).database,config.database);
  for(const patch of [{database:'production'},{mongoUri:'mongodb://u:p@127.0.0.1:27018/other_db'},{mongoUri:'mongodb://u:p@127.0.0.1:27018/smm_staging_test?authSource=admin'},{mongoUri:'mongodb://u:p@127.0.0.1:27018,other:27017/smm_staging_test'},{mongoUri:'mongodb://u:p@mongo:27017/db'},{clientId:'other'},{endpoint:'https://other.example.test/introspect'},{port:0},{extra:true}])assert.throws(()=>parseStagingConfig({...config,...patch}));
});
test('staging configuration refuses broad permissions and symlinks',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'smm-config-'));
  try{
    const file=join(dir,'private.json');
    await writeFile(file,JSON.stringify(config),{mode:0o600});
    assert.equal((await readStagingConfig(file)).subject,'subject');
    await symlink(file,join(dir,'link'));
    await assert.rejects(readStagingConfig(join(dir,'link')));
    await chmod(file,0o644);
    await assert.rejects(readStagingConfig(file));
  }finally{await rm(dir,{recursive:true,force:true});}
});
