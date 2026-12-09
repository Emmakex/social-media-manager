// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Explicit one-shot NEW database provisioning. Never modifies an existing DB,
// user or role, never deletes partial results. CLI reads owner-local secrets.
import { MongoClient } from 'mongodb';
import { constants as C } from 'node:fs';
import { lstat,realpath,open } from 'node:fs/promises';
import { join,resolve } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { IMAGE_DB_ROLES,IMAGE_UNIFIED_DB,IMAGE_UNIFIED_MONGO,parseImageDbSecrets,connectUnifiedImageMongo } from '../src/storage/image-unified-mongo.ts';
import { IMAGE_DRAFT_COLLECTION,IMAGE_DRAFT_TTL_INDEX } from '../src/storage/image-draft-storage.ts';
import { parseIntegratedMediaConfig } from '../src/runtime/integrated-media-config.ts';
export async function provisionNewMultimediaDatabase(admin:MongoClient,raw:unknown){
  const secrets=parseImageDbSecrets(raw),db=admin.db(IMAGE_UNIFIED_DB);
  const status=await admin.db('admin').command({connectionStatus:1});
  if(!status.authInfo?.authenticatedUserRoles?.some((x:{role:string;db:string})=>x.role==='root'&&x.db==='admin'))throw Error('admin identity required');
  const existing=await admin.db('admin').command({listDatabases:1,nameOnly:true,authorizedDatabases:false});
  if(existing.databases.some((x:{name:string})=>x.name===IMAGE_UNIFIED_DB)||
    (await db.listCollections().toArray()).length||
    (await db.command({usersInfo:1})).users.length||
    (await db.command({rolesInfo:1,showBuiltinRoles:false})).roles.length)throw Error('existing multimedia database evidence; stop');
  const wc={w:'majority',j:true} as const;
  for(const r of Object.values(IMAGE_DB_ROLES))await db.createCollection(r.collection,{writeConcern:wc});
  await db.collection(IMAGE_DRAFT_COLLECTION).createIndex({purgeAt:1},{name:IMAGE_DRAFT_TTL_INDEX,expireAfterSeconds:0,writeConcern:wc});
  for(const [k,r] of Object.entries(IMAGE_DB_ROLES)){
    await db.command({createRole:r.role,privileges:[{resource:{db:IMAGE_UNIFIED_DB,collection:r.collection},actions:[...r.actions]}],roles:[],writeConcern:wc});
    await db.command({createUser:r.user,pwd:secrets[k as keyof typeof secrets],roles:[{role:r.role,db:IMAGE_UNIFIED_DB}],mechanisms:['SCRAM-SHA-256'],writeConcern:wc});
  }
}
async function privateText(dir:string,name:string){
  const s=await lstat(dir);
  if(resolve(dir)!==dir||await realpath(dir)!==dir||!s.isDirectory()||s.uid!==process.getuid?.()||(s.mode&0o7777)!==0o700)throw Error('unsafe private root');
  const f=await open(join(dir,name),C.O_RDONLY|C.O_NOFOLLOW|C.O_NONBLOCK);
  try{
    const st=await f.stat();
    if(!st.isFile()||st.uid!==process.getuid?.()||(st.mode&0o7777)!==0o600||st.nlink!==1||st.size<1||st.size>16384)throw Error('unsafe private file');
    const b=Buffer.alloc(st.size+1);let n=0;
    while(n<b.length){const r=await f.read(b,n,b.length-n,n);if(!r.bytesRead)break;n+=r.bytesRead;}
    if(n!==st.size)throw Error('private file changed');return new TextDecoder('utf-8',{fatal:true}).decode(b.subarray(0,n));
  }finally{await f.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  let admin:MongoClient|undefined;
  try{
    if(process.getuid?.()===0||process.argv.length!==3||process.argv[2]!=='--provision-new-database')throw Error('explicit owner action required');
    process.umask(0o077);
    const root=join(homedir(),'.smm-multimedia'),config=await privateText(root,'multimedia.json'),parsed:unknown=JSON.parse(config);
    if(config!==JSON.stringify(parsed)+'\n')throw Error('noncanonical config');
    const cfg=parseIntegratedMediaConfig(parsed),env=await privateText(join(homedir(),'.smm-private-staging'),'mongo.env');
    const match=/^MONGO_INITDB_ROOT_USERNAME=([A-Za-z0-9_-]{1,64})\nMONGO_INITDB_ROOT_PASSWORD=([A-Za-z0-9_-]{32,256})\n$/.exec(env);
    if(!match)throw Error('unexpected admin credential format');
    admin=new MongoClient(IMAGE_UNIFIED_MONGO,{auth:{username:match[1],password:match[2]},authSource:'admin',directConnection:true,retryWrites:false,
      serverSelectionTimeoutMS:5000,connectTimeoutMS:5000,maxPoolSize:1});
    await admin.connect();
    const f=await open(join(root,'mongo-provision.started'),C.O_WRONLY|C.O_CREAT|C.O_EXCL|C.O_NOFOLLOW,0o600);
    try{await f.writeFile('new multimedia database provisioning claimed\n');await f.sync();}finally{await f.close();}
    const d=await open(root,C.O_RDONLY|C.O_DIRECTORY|C.O_NOFOLLOW);try{await d.sync();}finally{await d.close();}
    await provisionNewMultimediaDatabase(admin,cfg.database);
    await admin.close();admin=undefined;
    const runtime=await connectUnifiedImageMongo(cfg.database);await runtime.close();
    console.log('MULTIMEDIA_MONGO_PROVISIONED_EXACT_ROLES_VERIFIED');
  }catch{console.error('MULTIMEDIA_MONGO_DENIED_OR_INCOMPLETE_PRESERVE_EVIDENCE_NO_RETRY');process.exitCode=1;}
  finally{await admin?.close().catch(()=>{});}
}
