// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline package only. No imports, connections, gates, or service starts.
import { randomBytes } from 'node:crypto';
import { mkdir,open,lstat,realpath } from 'node:fs/promises';
import { constants as C } from 'node:fs';
import { join,resolve } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { makeOwnerVerifier } from '../src/runtime/owner-session.ts';
import { parseIntegratedMediaConfig } from '../src/runtime/integrated-media-config.ts';
const random=()=>randomBytes(32).toString('hex');
export async function makeMultimediaPackage(){
  const reviewPassword=random(),executionPassword=random();
  const config={mode:'integrated-media',database:{drafts:random(),reviews:random(),grants:random(),execution:random()},
    reviewVerifier:await makeOwnerVerifier(reviewPassword),executionVerifier:await makeOwnerVerifier(executionPassword)};
  parseIntegratedMediaConfig(config);
  return {'multimedia.json':config,'owner-browser-keys.json':{reviewPassword,executionPassword}};
}
export async function writeMultimediaPackage(root:string){
  const files=await makeMultimediaPackage();
  const parent=resolve(root,'..'),st=await lstat(parent);
  if(resolve(root)!==root||await realpath(parent)!==parent||!st.isDirectory()||st.uid!==process.getuid?.()||(st.mode&0o022)!==0)throw Error('unsafe package parent');
  await mkdir(root,{mode:0o700});
  for(const [name,value] of Object.entries(files)){
    const f=await open(join(root,name),C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600);
    try{await f.writeFile(JSON.stringify(value)+'\n');await f.sync();}finally{await f.close();}
  }
  await mkdir(join(root,'media-assets'),{mode:0o700});
  const dir=await open(root,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);try{await dir.sync();}finally{await dir.close();}
  const p=await open(parent,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);try{await p.sync();}finally{await p.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.getuid?.()===0||process.argv.length!==3||process.argv[2]!=='--prepare')throw Error('explicit owner-local prepare required');
    process.umask(0o077);
    await writeMultimediaPackage(join(homedir(),'.smm-multimedia'));
    console.log('MULTIMEDIA_PRIVATE_PACKAGE_PREPARED_NO_ACTIVATION');
  }catch{console.error('MULTIMEDIA_PACKAGE_DENIED_OR_INCOMPLETE_PRESERVE_FILES');process.exitCode=1;}
}
