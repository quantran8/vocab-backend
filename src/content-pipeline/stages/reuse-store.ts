import { join } from 'node:path';
import { CollectionSpec } from '../collections/collection.types';
import { JsonlStore } from '../jsonl';
import { collectionDir } from '../paths';

/**
 * One line of reuse.jsonl: the meanings of another collection that this one lists in its own topics.
 * No meanings means none of them fits, so this collection generates its own.
 */
export interface ReusedEntry { key: string; from: string; meanings: { meaningId: string; topic: string }[]; model: string }

export const reuseStore = (spec: CollectionSpec) => new JsonlStore<ReusedEntry>(join(collectionDir(spec.slug), 'reuse.jsonl'));

/** Entries taught with another collection's meanings, which this one must not generate again. */
export const reusedKeys = (spec: CollectionSpec) =>
  new Set(spec.reuseFrom ? [...reuseStore(spec).rows.values()].filter((r) => r.meanings.length > 0).map((r) => r.key) : []);
