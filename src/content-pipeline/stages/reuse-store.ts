import { join } from 'node:path';
import { CollectionSpec } from '../collections/collection.types';
import { JsonlStore } from '../jsonl';
import { collectionDir } from '../paths';

/**
 * One line of reuse.jsonl: the meanings of another collection that this one lists in its own topics.
 * No meanings means none of them fits, so this collection generates its own. `missing` names a use this collection
 * needs besides the listed meanings: the entry is then generated too, for that use only.
 */
export interface ReusedEntry { key: string; from: string; meanings: { meaningId: string; topic: string }[]; missing?: string; model: string }

export const reuseStore = (spec: CollectionSpec) => new JsonlStore<ReusedEntry>(join(collectionDir(spec.slug), 'reuse.jsonl'));

/** Entries taught only with another collection's meanings, which this one must not generate again. */
export const reusedKeys = (spec: CollectionSpec) =>
  new Set(spec.reuseFrom ? [...reuseStore(spec).rows.values()].filter((r) => r.meanings.length > 0 && !r.missing).map((r) => r.key) : []);

/** What to generate for an entry that also lists another collection's meanings, per key. */
export const missingUses = (spec: CollectionSpec) =>
  new Map(spec.reuseFrom ? [...reuseStore(spec).rows.values()].flatMap((r) => (r.meanings.length > 0 && r.missing ? [[r.key, r.missing] as const] : [])) : []);
