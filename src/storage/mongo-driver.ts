// Copyright (c) 2026 Eduardo Yauri. All rights reserved.
import type { Collection, Filter, UpdateFilter } from 'mongodb';
import type { Aggregate, CollectionPort } from './mongo-publication.ts';

// Keep driver details behind the internal storage contract. No public credentials or connection defaults.
export function mongoCollectionPort(collection: Collection<Aggregate>): CollectionPort {
  return {
    insertOne: async (document) => {
      const result = await collection.insertOne(document, { writeConcern: { w: 'majority', j: true } });
      if (!result.acknowledged) throw new Error('unacknowledged insert');
      return result;
    },
    findOne: (filter) => collection.findOne(filter as Filter<Aggregate>, { readPreference: 'primary', readConcern: { level: 'majority' } }),
    updateOne: async (filter, update) => {
      const result = await collection.updateOne(filter as Filter<Aggregate>, update as UpdateFilter<Aggregate>, { writeConcern: { w: 'majority', j: true } });
      if (!result.acknowledged) throw new Error('unacknowledged update');
      return { modifiedCount: result.modifiedCount };
    }
  };
}
