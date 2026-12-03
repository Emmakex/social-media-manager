// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Local CLI, never exposed in ChatGPT, no network listener.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { readOwnerEnrollment } from '../src/providers/linkedin-enrollment-reader.ts';
import { createLinkedInTextAdapter } from '../src/providers/linkedin-text.ts';
import { preparePilot,readPilot,executePilot } from '../src/service/linkedin-owner-pilot.ts';
async function main(){
  if(process.getuid?.()===0||!process.stdin.isTTY||!process.stdout.isTTY||process.argv.length!==3)throw Error('interactive owner terminal required');
  process.umask(0o077);
  const dir=join(homedir(),'.smm-linkedin-pilot'),vault=join(homedir(),'.smm-linkedin-personal');
  const rl=createInterface({input:process.stdin,output:process.stdout,terminal:true});
  try{
    const mode=process.argv[2];
    if(mode==='prepare'){
      const e=await readOwnerEnrollment(vault);
      console.log('Introduce el texto de la publicación, una línea por vez. Finaliza con una línea que contenga solo FIN.');
      const lines:string[]=[];let size=0;
      for(;;){const line=await rl.question('> ');if(line==='FIN')break;size+=line.length+1;if(size>6000)throw Error('text limit');lines.push(line);}
      const p=await preparePilot(dir,e.accountId,lines.join('\n'));
      console.log(JSON.stringify(p,null,2));console.log('PILOT_PREVIEW_READY; no publication sent');return;
    }
    if(mode==='preview'){console.log(JSON.stringify(await readPilot(dir),null,2));return;}
    if(mode!=='apply')throw Error('unsupported mode');
    const p=await readPilot(dir),e=await readOwnerEnrollment(vault);
    console.log(JSON.stringify(p,null,2));
    console.log('Una única publicación pública real. Confirma la documentación legal, el consentimiento y el texto exacto. No se reintentará.');
    const answer=await rl.question('Escribe PUBLICAR '+p.hash+': ');
    if(answer!=='PUBLICAR '+p.hash){console.log('PILOT_CANCELLED');return;}
    const r=await executePilot(dir,p.hash,e.accountId,createLinkedInTextAdapter(vault).submit);
    console.log(JSON.stringify(r,null,2));
  }finally{rl.close();}
}
main().catch(()=>{console.error('PILOT_BLOCKED: check plan, permissions, expiry or existing claim. Never delete a claim to retry.');process.exitCode=1;});
