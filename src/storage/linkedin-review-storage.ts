// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner review-only DB: durable metadata, no TTL and no submission/update privilege.
import { MongoClient,type Collection } from 'mongodb';
import { ApprovalLedger,mongoApprovalPort,type ApprovalRecord } from './linkedin-approval-ledger.ts';
export const ledgerDatabase='smm_owner_approvals',ledgerCollection='approval_ledger';
export function parseReviewDatabaseUri(uri:unknown){
  if(typeof uri!=='string'||!/^mongodb:\/\/smm_review_writer:[a-f0-9]{64}@127\.0\.0\.1:27018\/smm_owner_approvals$/.test(uri))throw Error('dedicated approval database required');
  return uri;
}
export async function assertDurableLedger(c:Collection<ApprovalRecord>){
  const indexes=await c.listIndexes().toArray();
  if(!indexes.some(i=>i.name==='_id_'&&Object.keys(i.key).length===1&&i.key._id===1)||
    indexes.some(i=>Object.hasOwn(i,'expireAfterSeconds')))throw Error('approval ledger index policy failed');
}
export async function connectReviewLedger(uri:unknown){
  const client=new MongoClient(parseReviewDatabaseUri(uri),{directConnection:true,retryWrites:false,serverSelectionTimeoutMS:5000,connectTimeoutMS:5000,maxPoolSize:4});
  try{
    await client.connect();
    const c=client.db(ledgerDatabase).collection<ApprovalRecord>(ledgerCollection);
    await assertDurableLedger(c);
    const port=mongoApprovalPort(c);
    const ledger=new ApprovalLedger({...port,updateOne:async()=>{throw Error('submission disabled in review mode');}});
    return {ledger,close:()=>client.close()};
  }catch(e){await client.close();throw e;}
}
