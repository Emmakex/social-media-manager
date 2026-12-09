// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Private composition candidate. No listener or production gateway registration.
import { createOwnerImageExecutionAuthority,type ImageExecutionAccess } from './owner-image-execution-authority.ts';
import { createApprovedImageExecution } from './approved-image-execution.ts';
import { buildImageExecutionServer } from '../mcp/image-execution-tools.ts';
import { createApprovedImageHttpsSession } from '../providers/linkedin-image-asset-https.ts';
import { readOwnerEnrollment } from '../providers/linkedin-enrollment-reader.ts';
import type { ImageExecutionLedger } from '../storage/image-execution-ledger.ts';
type Dependencies=Parameters<typeof createOwnerImageExecutionAuthority>[0]&Readonly<{
  ledger:ImageExecutionLedger;vault:string;
}>;
export function createImageExecutionComposition(d:Dependencies){
  const authority=createOwnerImageExecutionAuthority(d);
  return Object.freeze({
    ownerReview:authority.review,ownerAuthorize:authority.authorize,
    createServer:(authorize:()=>Promise<ImageExecutionAccess>)=>buildImageExecutionServer({authorize,ledger:d.ledger,
      apply:(q,requestAuthorize)=>createApprovedImageExecution({ledger:d.ledger,now:d.now,
        resolveAuthorizedSnapshot:authority.resolver(requestAuthorize),readEnrollment:()=>readOwnerEnrollment(d.vault,d.now),
        sessionFactory:createApprovedImageHttpsSession}).apply(q)
    })
  });
}
