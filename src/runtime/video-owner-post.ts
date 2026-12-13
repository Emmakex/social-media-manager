// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner-only publication of the already available original. No upload or retry.
import { createHash } from 'node:crypto';
import { constants as C } from 'node:fs';
import { open,lstat,realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { readCompletedVideoReceipt } from './video-owner-readiness.ts';
import { readOwnerEnrollment } from '../providers/linkedin-enrollment-reader.ts';
import { verifyLinkedInMember } from '../providers/linkedin-identity.ts';
import { buildVideoPostPayload,createVideoIdentityHttpsTransportCandidate,probeUploadedVideoAvailabilityCandidate,createSingleVideoPostTransport } from '../providers/linkedin-video-upload-https.ts';
import { VIDEO_VERSION } from '../providers/linkedin-rest-video-contract.ts';
export const draft=Object.freeze({
  title:'Escenora | La última mentira — Episodios 1-5',
  commentary:"Escenora | Una nueva generación de producción audiovisual\n\nPresentamos los cinco primeros episodios de La última mentira, una microserie original que refleja nuestra capacidad creativa, narrativa y tecnológica.\n\nEn Escenora combinamos creatividad humana, dirección audiovisual e inteligencia artificial para desarrollar producciones profesionales con un alto nivel de exigencia visual, narrativa y técnica.\n\nNuestra capacidad de producción abarca:\n\n🎬 Miniseries, micronovelas y series de ficción.\n🎥 Spots publicitarios y campañas audiovisuales.\n🏢 Vídeos corporativos y contenido de marca.\n📱 Producciones para redes sociales y plataformas digitales.\n🎭 Creación y desarrollo de personajes originales.\n🎙️ Locución, doblaje, diseño sonoro y ambientación musical.\n\nTrabajamos cada producción cuidando los detalles que marcan la diferencia:\n\n• Continuidad visual y narrativa entre escenas.\n• Consistencia facial, física y de vestuario de los personajes.\n• Dirección artística, iluminación y composición cinematográfica.\n• Interpretación, expresividad y sincronización labial.\n• Coherencia de escenarios y ambientación.\n• Guion, montaje y posproducción.\n\nLa inteligencia artificial es parte de nuestra tecnología. La creatividad, la dirección artística y el criterio profesional son el centro de nuestro trabajo.\n\nLa última mentira es una muestra de lo que podemos desarrollar.\n\n¿Tienes una historia que contar, una marca que impulsar o una campaña que producir?\n\nEn Escenora podemos convertirla en una producción audiovisual.\n\nHablemos de tu próximo proyecto.\n\n#Escenora #ProducciónAudiovisual #Publicidad #ProducciónVirtual #InteligenciaArtificial #Storytelling #Creatividad #Miniseries #BrandedContent",
  visibility:'PUBLIC' as const
});
// The pure review hash accepts structural evidence for binding tests. The live
// controller still obtains the exact original exclusively from its strict reader.
type Receipt=Readonly<{owner:string;video:string;sha256:string;byteLength:number;parts:number}>;
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
function deny():never{throw Error('video post denied');}
export function videoPostReview(receipt:Receipt,accountId:string,expiresAt:number,now:number){
  if(!/^[a-f0-9]{64}$/.test(receipt.sha256)||!Number.isSafeInteger(receipt.byteLength)||receipt.byteLength<16||receipt.byteLength>160*1024*1024||!Number.isSafeInteger(receipt.parts)||receipt.parts<1||receipt.parts>64||
    !/^linkedin-personal:[a-f0-9]{64}$/.test(accountId)||!Number.isSafeInteger(expiresAt)||expiresAt<=now||expiresAt-now>600000)deny();
  const body=buildVideoPostPayload(receipt.owner,receipt.video,draft.commentary,draft.title);
  return hash(['video-post-original-v1',accountId,receipt.owner,receipt.video,receipt.sha256,receipt.byteLength,receipt.parts,VIDEO_VERSION,expiresAt,body]);
}
export async function runOriginalVideoPost(confirm:(review:Readonly<{title:string;commentary:string;visibility:string;byteLength:number;reviewHash:string;expiresAt:number}>)=>Promise<string>,signal:AbortSignal){
  const home='/home/ubuntu',vault=join(home,'.smm-linkedin-personal'),root=join(home,'.smm-linkedin-video-attempts');
  if(!process.getuid?.()||signal.aborted)deny();
  const e=await readOwnerEnrollment(vault);
  const receipt=await readCompletedVideoReceipt(home,'urn:li:person:'+e.subject);
  const path=join(root,hash(['video-post-once',receipt.owner,receipt.sha256])+'.post.jsonl');
  try{await lstat(path);deny();}catch(err){if((err as NodeJS.ErrnoException).code!=='ENOENT')throw err;}
  const expiresAt=Date.now()+600000,reviewHash=videoPostReview(receipt,e.accountId,expiresAt,Date.now());
  const answer=await confirm(Object.freeze({...draft,byteLength:receipt.byteLength,reviewHash,expiresAt}));
  if(answer!=='PUBLISH '+reviewHash||signal.aborted||Date.now()>=expiresAt)deny();
  const check=async()=>{
    if(signal.aborted||Date.now()>=expiresAt)deny();
    const current=await readOwnerEnrollment(vault),r=await readCompletedVideoReceipt(home,receipt.owner);
    if(current.accountId!==e.accountId||current.expiresAt!==e.expiresAt||current.credentials.clientId!==e.credentials.clientId||
      current.credentials.clientSecret!==e.credentials.clientSecret||current.credentials.accessToken!==e.credentials.accessToken||
      videoPostReview(r,current.accountId,expiresAt,Date.now())!==reviewHash)deny();
  };
  await check();
  const deadline=AbortSignal.any([signal,AbortSignal.timeout(Math.max(1,expiresAt-Date.now()))]);
  const m=await verifyLinkedInMember(e.credentials,createVideoIdentityHttpsTransportCandidate(e.credentials,deadline));
  if(m.subject!==e.subject||m.expiresAt!==e.expiresAt)deny();
  await check();
  if(await probeUploadedVideoAvailabilityCandidate(receipt.owner,receipt.video,e.credentials.accessToken,deadline)!=='available')deny();
  const availableAt=Date.now();
  await check();
  const d=await lstat(root);
  if(!d.isDirectory()||d.uid!==process.getuid?.()||(d.mode&0o7777)!==0o700||await realpath(root)!==root)deny();
  const f=await open(path,C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW|C.O_APPEND,0o600);
  async function record(data:unknown){await f.writeFile(JSON.stringify({at:Date.now(),data})+'\n');await f.sync();}
  try{
    await record({stage:'claimed',reviewHash,sha256:receipt.sha256,video:receipt.video});
    const dir=await open(root,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);
    try{await dir.sync();}finally{await dir.close();}
    const send=createSingleVideoPostTransport(receipt.owner,receipt.video,draft.commentary,draft.title,e.credentials.accessToken,deadline);
    await record({stage:'post-started',reviewHash,availableAt});
    await check();
    if(Date.now()-availableAt>30000||deadline.aborted)deny();
    let result:Awaited<ReturnType<typeof send>>|{state:'unknown';providerId:null;httpStatus:null};
    try{result=await send();}catch{result={state:'unknown',providerId:null,httpStatus:null};}
    await record({stage:'outcome',reviewHash,...result});
    return Object.freeze({...result,retryAllowed:false,publicationVerified:false});
  }finally{await f.close();}
}
