// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// RFC 7662 adapter. Configuration and client credentials are supplied by the server.
export type IntrospectionConfig=Readonly<{
  endpoint:string; clientId:string; clientSecret:string; timeoutMs?:number;
}>;
const maxBytes=32768;
function encode(value:string){return new URLSearchParams({v:value}).toString().slice(2);}
function unavailable(){return new Error('Token introspection unavailable');}

export function createIntrospector(config:IntrospectionConfig,send:typeof fetch=fetch){
  const u=new URL(config.endpoint);
  const timeoutMs=config.timeoutMs??3000;
  if(u.protocol!=='https:'||u.username||u.password||u.search||u.hash||
     !config.clientId||!config.clientSecret||config.clientId.length>1024||config.clientSecret.length>4096||
     !Number.isSafeInteger(timeoutMs)||timeoutMs<100||timeoutMs>10000){
    throw Error('Invalid introspection configuration');
  }
  const endpoint=u.href;
  const authorization='Basic '+Buffer.from(encode(config.clientId)+':'+encode(config.clientSecret),'utf8').toString('base64');
  return async(token:string):Promise<unknown>=>{
    if(typeof token!=='string'||!token||token.length>8192||!/^[A-Za-z0-9._~+\/-]+=*$/.test(token))throw unavailable();
    const signal=AbortSignal.timeout(timeoutMs);
    try{
      const response=await send(endpoint,{
        method:'POST',redirect:'error',cache:'no-store',signal,
        headers:{authorization,accept:'application/json','content-type':'application/x-www-form-urlencoded'},
        body:new URLSearchParams({token,token_type_hint:'access_token'}).toString()
      });
      if(!response.ok||response.redirected||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??'')||
         Number(response.headers.get('content-length')??0)>maxBytes||!response.body){
        if(response.body)void response.body.cancel().catch(()=>{});
        throw unavailable();
      }
      const reader=response.body.getReader();
      let size=0;
      const chunks:Uint8Array[]=[];
      try{
        for(;;){
          const {done,value}=await reader.read();
          if(done)break;
          size+=value.byteLength;
          if(size>maxBytes)throw unavailable();
          chunks.push(value);
        }
      }catch{
        void reader.cancel().catch(()=>{});
        throw unavailable();
      }finally{reader.releaseLock();}
      const parsed:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
      if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||typeof (parsed as Record<string,unknown>).active!=='boolean')throw unavailable();
      return parsed;
    }catch{
      // Do not leak credentials, provider response bodies or network details into MCP errors.
      throw unavailable();
    }
  };
}
