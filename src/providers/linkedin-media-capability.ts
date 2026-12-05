// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Owner-terminal capability inventory. No image, post, refresh, scope change or
// provider capability probe by mutation. Only existing enrollment and optional
// official read-only token introspection and UserInfo verification.
import { readOwnerEnrollment,reverifyOwnerEnrollment } from './linkedin-enrollment-reader.ts';
import { linkedInScopes } from './linkedin-identity.ts';

const introspection='https://www.linkedin.com/oauth/v2/introspectToken';
const userinfo='https://api.linkedin.com/v2/userinfo';

export async function inspectLinkedInMediaCapability(
  vault:string,mode:'local-only'|'verify-read-only',send:typeof fetch=fetch,now=Date.now
){
  if(mode!=='local-only'&&mode!=='verify-read-only')throw Error('invalid capability inspection mode');
  let introspected=false,identityRead=false;
  // Additional fixed-method allowlist prevents this diagnostic from acquiring
  // a write path if the existing enrollment verifier is extended later.
  const readOnly:typeof fetch=async(url,init)=>{
    if(mode!=='verify-read-only'||init?.redirect!=='error'||init.cache!=='no-store')
      throw Error('diagnostic network denied');
    if(url===introspection&&init.method==='POST'&&!introspected&&!identityRead){
      introspected=true;
    }else if(url===userinfo&&init.method==='GET'&&introspected&&!identityRead){
      identityRead=true;
    }else throw Error('diagnostic endpoint denied');
    return send(url,init);
  };
  if(mode==='verify-read-only'){
    await reverifyOwnerEnrollment(vault,readOnly,now);
    if(!introspected||!identityRead)throw Error('incomplete identity verification');
  }else await readOwnerEnrollment(vault,now);
  // This report intentionally contains no subject, name, IDs, account hash,
  // vault path, token, provider body or expiry. Stored policy is not proof of
  // current token scope or of an enabled Developer Portal product.
  return Object.freeze({
    schema:'linkedin-media-capability-inventory-v1',
    identity:mode==='verify-read-only'?'reverified':'stored-not-reverified',
    scopeEvidence:mode==='verify-read-only'?'provider-introspection':'local-enrollment',
    scopes:Object.freeze([...linkedInScopes]),
    developerPortalProducts:'operator-review-required',
    legacyImageWriteEntitlement:'unverified',
    legacySynchronousUpload:'unverified',
    legacyAccessibilityAlt:'unverified',
    versionedImageWriteEntitlement:'unverified',
    versionedImageRead:'not-authorized-by-documented-enrolled-scopes',
    versionedPostEntitlement:'unverified',
    selectedApiFamily:null,
    imageReadinessEstablished:false,
    publicationEnabled:false,
    noProviderMutation:true
  });
}
