// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner terminal preflight/status only. Intentionally no apply/run mode.
import { homedir,userInfo } from 'node:os';
import { inspectOwnerAssetPilot,prepareOwnerAssetPilot } from '../src/service/image-asset-pilot-preflight.ts';
async function main(){
  if(typeof process.getuid!=='function'||process.getuid()===0||!process.stdin.isTTY||!process.stdout.isTTY||process.argv.length!==3)
    throw Error('interactive owner terminal required');
  process.umask(0o077);
  // Ignore a caller-supplied root; reject HOME differing from OS account home.
  const owner=userInfo();
  if(owner.uid!==process.getuid()||owner.homedir!==homedir())throw Error('unexpected owner home');
  const mode=process.argv[2];
  if(mode!=='preflight'&&mode!=='status')throw Error('preflight/status only');
  const report=mode==='preflight'?await prepareOwnerAssetPilot(owner.homedir):await inspectOwnerAssetPilot(owner.homedir);
  console.log(JSON.stringify(report,null,2));
  console.log('IMAGE_ASSET_PILOT_LOCAL_ONLY_NO_PROVIDER_REQUEST');
}
main().catch(()=>{console.error('IMAGE_ASSET_PILOT_BLOCKED: preserve existing journal; do not retry or remove it.');process.exitCode=1;});
