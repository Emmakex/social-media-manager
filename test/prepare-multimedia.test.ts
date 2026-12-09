// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp,rm,readdir,lstat,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeMultimediaPackage,writeMultimediaPackage } from '../scripts/prepare-multimedia.ts';
import { parseUnifiedImageConfig } from '../src/runtime/image-unified-config.ts';
import { verifyOwnerPassword } from '../src/runtime/owner-session.ts';
const callback='https://chatgpt.com/connector/oauth/synthetic-multimedia';
test('offline package pins callback and resource, keeps credentials separate and creates no gates',async()=>{
  await assert.rejects(makeMultimediaPackage('https://chatgpt.com/connector/oauth/*'));
  const parent=await mkdtemp(join(tmpdir(),'smm-multimedia-package-')),root=join(parent,'private');
  try{
    await writeMultimediaPackage(root,callback);
    await assert.rejects(writeMultimediaPackage(root,callback));
    assert.deepEqual((await readdir(root)).sort(),['chatgpt-client.json','media-assets','multimedia.json','owner-browser-keys.json','owner-login.json','plan.json','realm.json']);
    for(const n of await readdir(root)){const st=await lstat(join(root,n));assert.equal(st.mode&0o7777,st.isDirectory()?0o700:0o600);}
    const json=async(n:string)=>JSON.parse(await readFile(join(root,n),'utf8'));
    const cfg=parseUnifiedImageConfig(await json('multimedia.json')),realm=await json('realm.json'),keys=await json('owner-browser-keys.json');
    assert.equal(realm.users[0].id,cfg.subject);assert.deepEqual(realm.clients[0].redirectUris,[callback]);
    assert.equal(realm.clients[0].attributes['pkce.code.challenge.method'],'S256');
    assert.equal(realm.clients[1].clientId,cfg.resource);assert.equal(realm.clients[1].secret,cfg.resourceSecret);
    assert.equal(await verifyOwnerPassword(cfg.reviewVerifier,keys.reviewPassword),true);
    assert.equal(await verifyOwnerPassword(cfg.executionVerifier,keys.reviewPassword),false);
    assert.equal(await verifyOwnerPassword(cfg.executionVerifier,keys.executionPassword),true);
    assert.equal((await json('plan.json')).activationEnabled,false);
  }finally{await rm(parent,{recursive:true,force:true});}
});
