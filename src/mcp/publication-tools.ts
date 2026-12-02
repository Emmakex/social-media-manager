// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import type { Context, PublicationService } from '../service/publication-service.ts';

// Transport-neutral contract for a future official MCP SDK server.
// No session authentication or network listener exists in this module.
export const toolSpecs = {
  social_create_draft: ['text'],
  social_plan_publish: ['draftId','accountId'],
  social_preview_post: ['draftId','planId'],
  social_apply_publish: ['draftId','planId','hash'],
  social_get_receipt: ['draftId','planId']
} as const;
type Tool = keyof typeof toolSpecs;

function parse(name: Tool, value: unknown): Record<string,string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid arguments');
  const obj = value as Record<string,unknown>;
  const fields: readonly string[] = toolSpecs[name];
  if (Object.keys(obj).length !== fields.length || !fields.every(k=>Object.hasOwn(obj,k))) throw new Error('invalid arguments');
  const output: Record<string,string> = Object.create(null);
  for (const key of fields) {
    const item = obj[key];
    if (typeof item !== 'string' || !item.trim() || Array.from(item).length > (key==='text'?3000:256)) throw new Error('invalid arguments');
    if (key==='hash' && !/^[a-f0-9]{64}$/.test(item)) throw new Error('invalid hash');
    output[key]=item;
  }
  return output;
}
export async function invokePublicationTool(service: PublicationService, trustedContext: Context, name: string, args: unknown) {
  if (trustedContext.channel !== 'mcp') throw new Error('invalid channel');
  if (!Object.hasOwn(toolSpecs,name)) throw new Error('unknown tool');
  const input = parse(name as Tool,args);
  switch(name) {
    case 'social_create_draft': return service.createDraft(trustedContext,input.text);
    case 'social_plan_publish': return service.plan(trustedContext,input.draftId,input.accountId);
    case 'social_preview_post': return service.preview(trustedContext,input.draftId,input.planId);
    case 'social_apply_publish': return service.apply(trustedContext,input.draftId,input.planId,input.hash);
    case 'social_get_receipt': return service.receipt(trustedContext,input.draftId,input.planId);
    default: throw new Error('unknown tool');
  }
}
