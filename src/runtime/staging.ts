// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Local staging executable. No real social provider, approval UI or public bind.
import { pathToFileURL } from 'node:url';
import { MongoClient } from 'mongodb';
import { MongoPublicationStore, type Aggregate } from '../storage/mongo-publication.ts';
import { mongoCollectionPort } from '../storage/mongo-driver.ts';
import { PublicationService } from '../service/publication-service.ts';
import { McpResourcePolicy } from '../auth/mcp-resource.ts';
import { createIntrospector } from '../auth/introspection.ts';
import { startOAuthHttpLab } from '../mcp/oauth-http-lab.ts';
import { readStagingConfig, type StagingConfig } from './staging-config.ts';

export async function startStaging(c:StagingConfig){
  const mongo=new MongoClient(c.mongoUri,{serverSelectionTimeoutMS:5000,connectTimeoutMS:5000,maxPoolSize:5});
  try{
    await mongo.connect();
    const db=mongo.db(c.database);
    await db.command({ping:1});
    const store=new MongoPublicationStore(mongoCollectionPort(db.collection<Aggregate>('publications')));
    const service=new PublicationService({
      store,role:async(w,a)=>w===c.workspaceId&&a===c.actorId?'owner':null,
      account:async(w,id)=>w===c.workspaceId&&id==='mock-staging'?{id,workspaceId:w,provider:'mock',enabled:true}:null,
      submitMock:async()=>{throw Error('submission disabled in staging');}
    });
    const policy=new McpResourcePolicy({resource:c.resource,issuer:c.issuer},{
      introspect:createIntrospector(c),
      resolveBinding:async(issuer,subject)=>issuer===c.issuer&&subject===c.subject?{actorId:c.actorId,workspaceId:c.workspaceId,enabled:true}:null,
      draftOnly:true
    });
    const app=await startOAuthHttpLab(service,policy,{port:c.port,draftOnly:true});
    return {...app,close:async()=>{try{await app.close();}finally{await mongo.close();}}};
  }catch(e){await mongo.close();throw e;}
}
async function main(){
  if(process.argv.length!==3)throw Error('configuration path required');
  const app=await startStaging(await readStagingConfig(process.argv[2]));
  console.log('SMM staging listening on loopback; submission disabled');
  let stopping=false;
  const stop=()=>{if(stopping)return;stopping=true;void app.close().catch(()=>{process.exitCode=1;});};
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch(()=>{console.error('SMM staging startup failed; check private configuration and dependencies');process.exitCode=1;});
}
