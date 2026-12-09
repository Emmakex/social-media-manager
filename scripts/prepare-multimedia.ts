// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Offline package only. No imports, connections, gates, or service starts.
import { randomBytes,randomUUID } from 'node:crypto';
import { mkdir,open,lstat,realpath } from 'node:fs/promises';
import { constants as C } from 'node:fs';
import { join,resolve } from 'node:path';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { makeOwnerVerifier } from '../src/runtime/owner-session.ts';
import { parseUnifiedImageConfig,IMAGE_UNIFIED_CLIENT,IMAGE_UNIFIED_ISSUER } from '../src/runtime/image-unified-config.ts';
import { IMAGE_UNIFIED_ORIGIN,IMAGE_UNIFIED_RESOURCE } from '../src/runtime/image-unified-routing.ts';
import { IMAGE_UNIFIED_SCOPES } from '../src/auth/image-unified-oauth.ts';
const random=()=>randomBytes(32).toString('hex');
export async function makeMultimediaPackage(callback:string){
  if(!/^https:\/\/chatgpt\.com\/connector\/oauth\/[A-Za-z0-9_-]+$/.test(callback))throw Error('exact callback required');
  const subject=randomUUID(),ownerPassword=random(),rpSecret=random(),resourceSecret=random();
  const reviewPassword=random(),executionPassword=random();
  const config={mode:'multimedia',resource:IMAGE_UNIFIED_RESOURCE,issuer:IMAGE_UNIFIED_ISSUER,clientId:IMAGE_UNIFIED_CLIENT,callback,subject,resourceSecret,
    database:{drafts:random(),reviews:random(),grants:random(),execution:random()},
    reviewVerifier:await makeOwnerVerifier(reviewPassword),executionVerifier:await makeOwnerVerifier(executionPassword)};
  parseUnifiedImageConfig(config);
  const scopes=[...IMAGE_UNIFIED_SCOPES];
  const realm={realm:'smm-multimedia',displayName:'Kairoseth Multimedia',enabled:true,sslRequired:'all',registrationAllowed:false,
    resetPasswordAllowed:false,loginWithEmailAllowed:false,bruteForceProtected:true,failureFactor:5,accessTokenLifespan:300,
    ssoSessionIdleTimeout:1800,ssoSessionMaxLifespan:36000,attributes:{frontendUrl:IMAGE_UNIFIED_ORIGIN},
    users:[{id:subject,username:'smm-multimedia-owner',enabled:true,firstName:'Multimedia',lastName:'Owner',email:'multimedia-owner@example.invalid',
      emailVerified:false,requiredActions:[],credentials:[{type:'password',value:ownerPassword,temporary:false}]}],
    clientScopes:scopes.map(name=>({name,protocol:'openid-connect',attributes:{'include.in.token.scope':'true'},
      ...(name==='social:read'?{protocolMappers:[{name:'resource-audience',protocol:'openid-connect',protocolMapper:'oidc-audience-mapper',
        config:{'included.client.audience':IMAGE_UNIFIED_RESOURCE,'access.token.claim':'true','id.token.claim':'false','introspection.token.claim':'true'}}]}:{})})),
    clients:[{clientId:IMAGE_UNIFIED_CLIENT,enabled:true,protocol:'openid-connect',publicClient:false,clientAuthenticatorType:'client-secret',secret:rpSecret,
      standardFlowEnabled:true,directAccessGrantsEnabled:false,implicitFlowEnabled:false,serviceAccountsEnabled:false,redirectUris:[callback],webOrigins:[],
      attributes:{'pkce.code.challenge.method':'S256'},defaultClientScopes:[],optionalClientScopes:scopes,
      protocolMappers:[{name:'subject-identity',protocol:'openid-connect',protocolMapper:'oidc-sub-mapper',config:{'access.token.claim':'true','introspection.token.claim':'true','lightweight.claim':'false'}}]},
      {clientId:IMAGE_UNIFIED_RESOURCE,enabled:true,protocol:'openid-connect',publicClient:false,clientAuthenticatorType:'client-secret',secret:resourceSecret,
        standardFlowEnabled:false,directAccessGrantsEnabled:false,implicitFlowEnabled:false,serviceAccountsEnabled:false,attributes:{resource_url:IMAGE_UNIFIED_RESOURCE},defaultClientScopes:[],optionalClientScopes:[]}]};
  return {'multimedia.json':config,'realm.json':realm,'chatgpt-client.json':{clientId:IMAGE_UNIFIED_CLIENT,clientSecret:rpSecret,redirectUri:callback},
    'owner-login.json':{username:'smm-multimedia-owner',password:ownerPassword},
    'owner-browser-keys.json':{reviewPassword,executionPassword},
    'plan.json':{resource:IMAGE_UNIFIED_RESOURCE,issuer:IMAGE_UNIFIED_ISSUER,clientId:IMAGE_UNIFIED_CLIENT,scopes,pkce:'S256',activationEnabled:false}};
}
export async function writeMultimediaPackage(root:string,callback:string){
  const files=await makeMultimediaPackage(callback);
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
    if(process.getuid?.()===0||process.argv.length!==4||process.argv[2]!=='--prepare')throw Error('explicit owner-local prepare required');
    process.umask(0o077);
    await writeMultimediaPackage(join(homedir(),'.smm-multimedia'),process.argv[3]);
    console.log('MULTIMEDIA_PRIVATE_PACKAGE_PREPARED_NO_ACTIVATION');
  }catch{console.error('MULTIMEDIA_PACKAGE_DENIED_OR_INCOMPLETE_PRESERVE_FILES');process.exitCode=1;}
}
