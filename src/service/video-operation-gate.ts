// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Single gateway process interlock across long upload, publication and discard.
// Broker flock additionally protects individual media reads and physical deletion.
export function createVideoOperationGate(){
  let current:symbol|undefined;
  return Object.freeze({acquire(){
    if(current)throw Error('video operation already active');
    const token=Symbol();current=token;
    return ()=>{if(current===token)current=undefined;};
  }});
}
export type VideoOperationGate=ReturnType<typeof createVideoOperationGate>;
