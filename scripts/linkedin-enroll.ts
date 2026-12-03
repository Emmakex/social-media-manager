// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import { createReadStream,createWriteStream } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseCredentials,verifyLinkedInMember } from '../src/providers/linkedin-identity.ts';
import { saveOwnerEnrollment } from '../src/providers/linkedin-vault.ts';
async function main(){
  if(process.getuid?.()===0||process.argv.length!==2||process.stdin.isTTY)throw Error('owner terminal required');
  process.umask(0o077);
  const chunks:Buffer[]=[];let size=0;
  for await(const part of process.stdin){const b=Buffer.from(part);size+=b.length;if(size>16384)throw Error('input limit');chunks.push(b);}
  const c=parseCredentials(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  const member=await verifyLinkedInMember(c);
  const ttyIn=createReadStream('/dev/tty'),ttyOut=createWriteStream('/dev/tty');
  const rl=createInterface({input:ttyIn,output:ttyOut,terminal:true});
  try{
    const answer=await rl.question('Perfil verificado en LinkedIn: '+member.displayName+'\n¿Vincular exclusivamente esta cuenta personal? Escribe VINCULAR: ');
    if(answer!=='VINCULAR'){console.log('LINKEDIN_ENROLLMENT_CANCELLED');return;}
    await saveOwnerEnrollment(join(homedir(),'.smm-linkedin-personal'),c,member);
    console.log('LINKEDIN_PERSONAL_VERIFIED');
    console.log('expires_at='+new Date(member.expiresAt*1000).toISOString());
    console.log('publicationEnabled=false');
  }finally{rl.close();ttyIn.destroy();ttyOut.end();}
}
main().catch(()=>{console.error('LINKEDIN_ENROLLMENT_FAILED: review app, token, permissions or existing private directory locally');process.exitCode=1;});
