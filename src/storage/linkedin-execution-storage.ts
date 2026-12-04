// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Split database privileges: the web writer inserts; the execution client only claims and records.
import { MongoClient } from 'mongodb';
import { ApprovalLedger,mongoApprovalPort,type ApprovalRecord } from './linkedin-approval-ledger.ts';
import { assertDurableLedger,ledgerDatabase,ledgerCollection,parseReviewDatabaseUri } from './linkedin-review-storage.ts';
export function parseExecutionDatabaseUri(uri:unknown){
  if(typeof uri!=='string'||!/^mongodb:\/\/smm_execution_writer:[a-f0-9]{64}@127\.0\.0\.1:27018\/smm_owner_approvals$/.test(uri))throw Error('dedicated execution user required');
  return uri;
}
export async function connectExecutionLedger(reviewUri:unknown,executionUri:unknown){
  const opts={directConnection:true,retryWrites:false,serverSelectionTimeoutMS:5000,connectTimeoutMS:5000,maxPoolSize:4} as const;
  const reviewer=new MongoClient(parseReviewDatabaseUri(reviewUri),opts);
  const executor=new MongoClient(parseExecutionDatabaseUri(executionUri),opts);
  try{
    await reviewer.connect();await executor.connect();
    const a=reviewer.db(ledgerDatabase).collection<ApprovalRecord>(ledgerCollection);
    const b=executor.db(ledgerDatabase).collection<ApprovalRecord>(ledgerCollection);
    await assertDurableLedger(a);await assertDurableLedger(b);
    const insert=mongoApprovalPort(a),mutate=mongoApprovalPort(b);
    return {ledger:new ApprovalLedger({insertOne:insert.insertOne,findOne:mutate.findOne,updateOne:mutate.updateOne}),close:async()=>{try{await executor.close();}finally{await reviewer.close();}}};
  }catch(e){try{await executor.close();}finally{await reviewer.close();}throw e;}
}
