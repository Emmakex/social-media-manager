// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Unmounted owner-terminal candidate. Do not execute before independent
// source/runtime review, CI, and all conditional authorization gates pass.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat,readFile,realpath } from 'node:fs/promises';
import { hostname,homedir,userInfo } from 'node:os';
import { join,dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { runConfirmedOwnerAssetPilot } from '../src/service/image-asset-pilot-confirmation.ts';
import { createAssetPilotHttpsTransport } from '../src/providers/linkedin-image-asset-https.ts';

const runtimeSha256='33a44002e9325102d5c6b62ded489d780fa5de598991538bc3c83187718ce48f';
async function main(){
  if(process.platform!=='linux'||process.arch!=='x64'||hostname()!=='kairoseth-devops-01'||
    typeof process.getuid!=='function'||process.getuid()===0||!process.stdin.isTTY||!process.stdout.isTTY||
    process.argv.length!==4||process.argv[2]!=='compatibility-once'||!/^([a-f0-9]{40})$/.test(process.argv[3]))
    throw Error('reviewed interactive owner terminal required');
  process.umask(0o077);
  const owner=userInfo();
  if(owner.username!=='ubuntu'||owner.uid!==process.getuid()||owner.homedir!==homedir()||
    owner.homedir!==process.env.HOME||process.version!=='v24.24.0'||
    Object.keys(process.env).some(k=>!['PATH','HOME','TMPDIR','LANG','LC_ALL','TZ'].includes(k)))
    throw Error('unexpected owner or execution environment');
  const binary=await realpath(process.execPath),st=await lstat(binary);
  if(binary!==process.execPath||!st.isFile()||st.uid!==owner.uid||st.nlink!==1||
    (st.mode&0o7777)!==0o500||st.size<64||st.size>192*1024*1024)
    throw Error('unexpected private runtime');
  const h=createHash('sha256');
  for await(const part of createReadStream(binary))h.update(part);
  if(h.digest('hex')!==runtimeSha256)throw Error('runtime digest mismatch');
  const source=dirname(dirname(fileURLToPath(import.meta.url))),sourceCommit=process.argv[3];
  // This is an extra HEAD check, not a substitute for the independent
  // full-tree verifier required before launch.
  if(await realpath(source)!==source||
    await readFile(join(source,'.git','HEAD'),'utf8')!==sourceCommit+'\n')
    throw Error('detached source mismatch');
  const receipt=await runConfirmedOwnerAssetPilot({root:owner.homedir,sourceCommit,runtimeSha256,slot:'compatibility-03'},
    async review=>{
      console.log(JSON.stringify(review,null,2));
      console.log('COMPATIBILITY-03: ONE new synthetic image registration and conditional PUT only. Both previous claims retained. No post, GET image, retry or deletion.');
      console.log('An accepted PUT is uploaded-unverified. Preserve all journal evidence.');
      const rl=createInterface({input:process.stdin,output:process.stdout});
      try{return await rl.question('Type the exact confirmation above to proceed, or press Enter to cancel: ');}
      finally{rl.close();}
    },createAssetPilotHttpsTransport);
  console.log(JSON.stringify({state:receipt.state,stage:receipt.stage,
    imageIdKnown:receipt.image!==null,journalConfirmed:receipt.journalConfirmed,diagnostic:receipt.diagnostic,
    reconciliationRequired:receipt.reconciliationRequired,retryAllowed:false,
    readinessVerified:false,publicationEnabled:false},null,2));
  if(!receipt.journalConfirmed&&receipt.image!==null){
    // Last-resort local evidence if persistence failed. Never share this line.
    console.error('PRIVATE OWNER RECOVERY — retain locally; do not copy to chat or GitHub: '+receipt.image);
  }
  console.log('ASSET_PILOT_STOPPED_NO_RETRY_NO_PUBLICATION');
  if(!receipt.journalConfirmed||receipt.state!=='uploaded-unverified')process.exitCode=1;
}
main().catch(()=>{
  console.error('IMAGE_ASSET_PILOT_BLOCKED_OR_INTERRUPTED: preserve journal; do not retry.');
  process.exitCode=1;
});
