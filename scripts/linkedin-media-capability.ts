// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Local owner terminal only. No public route, secret output or provider write.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { inspectLinkedInMediaCapability } from '../src/providers/linkedin-media-capability.ts';

async function main(){
  if(typeof process.getuid!=='function'||process.getuid()===0||!process.stdin.isTTY||!process.stdout.isTTY||process.argv.length!==3)
    throw Error('interactive owner terminal required');
  const mode=process.argv[2];
  if(mode!=='local-only'&&mode!=='verify-read-only')throw Error('invalid mode');
  if(mode==='verify-read-only'){
    const rl=createInterface({input:process.stdin,output:process.stdout,terminal:true});
    try{
      const answer=await rl.question('Consultar únicamente la identidad y los permisos del token existente en LinkedIn, sin publicar ni crear activos. Escribe VERIFICAR: ');
      if(answer!=='VERIFICAR'){console.log('MEDIA_CAPABILITY_CANCELLED');return;}
    }finally{rl.close();}
  }
  const r=await inspectLinkedInMediaCapability(join(homedir(),'.smm-linkedin-personal'),mode);
  console.log(JSON.stringify(r,null,2));
  console.log('MEDIA_CAPABILITY_INVENTORY_ONLY_NO_PUBLICATION');
}
main().catch(()=>{console.error('MEDIA_CAPABILITY_BLOCKED');process.exitCode=1;});
