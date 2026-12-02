// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import { randomUUID } from 'node:crypto';
import type { MockAdapter, Outcome, Snapshot } from '../core/publication.ts';

export class MockProvider implements MockAdapter {
  calls = 0;
  mode: 'accepted' | 'failed' | 'throw' = 'accepted';
  async submit(_snapshot: Readonly<Snapshot>): Promise<Outcome> {
    this.calls++;
    if (this.mode === 'throw') throw new Error('simulated ambiguous transport failure');
    if (this.mode === 'failed') return { state: 'failed' };
    return { state: 'accepted', providerId: 'mock:' + randomUUID() };
  }
}
