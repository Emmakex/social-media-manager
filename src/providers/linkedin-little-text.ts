// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
// Plain-text commentary for versioned LinkedIn REST Posts only.
// Preserve deliberate standalone Unicode letter/number hashtags; escape all
// other reserved punctuation. Apply once, at the provider boundary, not to
// the approved human-readable text or media metadata.
// https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/little-text-format
export function encodeLinkedInCommentary(text:string):string{
  return text.replace(/(^|\s)(#[\p{L}\p{N}]+)(?=\s|$)|[|{}@\[\]()<>#\\*_~]/gu,
    (match,prefix:string|undefined,tag:string|undefined)=>tag!==undefined?(prefix??'')+tag:'\\'+match);
}
