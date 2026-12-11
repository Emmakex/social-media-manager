// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import test from 'node:test';
import assert from 'node:assert/strict';
import { collectImageReply,publicIpv4,reviewedDownloadTarget,retrieveChatGPTImage } from '../src/providers/chatgpt-image-download.ts';
import { MAX_IMAGE_BYTES } from '../src/core/linkedin-image-plan.ts';
const host='files.example.test',url='https://'+host+'/image?token=synthetic-secret';
const png=Buffer.from([137,80,78,71,13,10,26,10,1,2]);
const jpeg=Buffer.from([255,216,1,2,255,217]);
async function* chunks(...parts:Uint8Array[]){yield* parts;}
test('only canonical exact reviewed HTTPS host, no wildcard, credentials or redirect target',async()=>{
  assert.equal(reviewedDownloadTarget(url,[host]).hostname,host);
  for(const raw of ['http://'+host+'/image','https://'+host+'.evil.test/image','https://evil.test/image','https://'+host+'@evil.test/image','https://user@'+host+'/image','https://'+host+':444/image','https://'+host+':443/image','https://'+host+'/a/../image','https://'+host+'/image#secret','https://'+host+'/image\n','https://127.0.0.1/image','https://'+host+'./image'])assert.throws(()=>reviewedDownloadTarget(raw,[host]));
  for(const hosts of [[],['*.example.test'],['127.0.0.1'],['FILES.EXAMPLE.TEST']])assert.throws(()=>reviewedDownloadTarget(url,hosts));
  await assert.rejects(retrieveChatGPTImage(url,[]));
  await assert.rejects(retrieveChatGPTImage(url,[host],'image/gif'));
});
test('public IPv4 filter rejects private, link-local, CGNAT, reserved, mapped and non-IP answers',()=>{
  for(const ip of ['0.1.2.3','10.0.0.1','100.64.0.1','127.0.0.1','169.254.169.254','172.16.0.1','192.0.0.1','192.0.2.1','192.88.99.1','192.168.1.1','198.18.0.1','198.51.100.1','203.0.113.1','224.1.1.1','240.0.0.1','255.255.255.255','::1','::ffff:127.0.0.1','8.8.8.999','0x7f000001','localhost'])assert.equal(publicIpv4(ip),false,ip);
  assert.equal(publicIpv4('8.8.8.8'),true);
});
test('bounded collector accepts exact binary PNG or JPEG with optional length',async()=>{
  const r=await collectImageReply({status:200,headers:{'content-type':'image/png','content-length':String(png.length)},body:chunks(png.subarray(0,4),png.subarray(4))});
  assert.deepEqual(r.bytes,png);assert.equal(r.mime,'image/png');
  const j=await collectImageReply({status:200,headers:{'content-type':'image/jpeg'},body:chunks(jpeg)});
  assert.deepEqual(j.bytes,jpeg);assert.equal(j.mime,'image/jpeg');
});
test('rejects redirects, partial responses, expired URLs, compression, oversize and MIME mismatch',async()=>{
  const good={'content-type':'image/png'};
  for(const status of [201,206,301,302,307,308,401,403,404,429,500])await assert.rejects(collectImageReply({status,headers:good,body:chunks(png)}));
  for(const headers of [{},{'content-type':'text/html'},{'content-type':'image/webp'},{...good,'content-range':'bytes 0-9/10'},{...good,'content-encoding':'gzip'},{...good,'content-length':String(MAX_IMAGE_BYTES+1)},{...good,'content-length':'0'},{...good,'content-length':'01'},{...good,'content-length':'1'},{...good,'content-length':['10','10']},{...good,'content-type':['image/png','image/png']}])await assert.rejects(collectImageReply({status:200,headers,body:chunks(png)}));
  for(const body of [chunks(),chunks(jpeg),chunks(png,Buffer.alloc(MAX_IMAGE_BYTES))])await assert.rejects(collectImageReply({status:200,headers:good,body}));
});

test('bounded collector accepts WebP only with exact RIFF length and signature',async()=>{
  const webp=Buffer.alloc(20);webp.write('RIFF',0);webp.writeUInt32LE(12,4);webp.write('WEBPVP8L',8);
  const headers={'content-type':'image/webp','content-length':String(webp.length)};
  const result=await collectImageReply({status:200,headers,body:chunks(webp)});
  assert.equal(result.mime,'image/webp');assert.deepEqual(result.bytes,webp);
  const broken=Buffer.from(webp);broken.writeUInt32LE(13,4);
  for(const payload of [broken,png,jpeg,webp.subarray(0,19)])await assert.rejects(collectImageReply({status:200,headers:{'content-type':'image/webp'},body:chunks(payload)}));
});
