import { CollectionSpec } from './collection.types';
import { ACADEMIC } from './academic';
import { ADVANCED } from './advanced';
import { BUSINESS } from './business';
import { DAILY } from './daily';
import { ESSENTIAL } from './essential';
import { IELTS } from './ielts';
import { TOEFL } from './toefl';
import { TOEIC } from './toeic';

// A new collection is one spec file plus a line here; every stage is shared.
export const COLLECTIONS: CollectionSpec[] = [ESSENTIAL, BUSINESS, ADVANCED, IELTS, TOEIC, DAILY, ACADEMIC, TOEFL];

export function collectionBySlug(slug: string): CollectionSpec {
  const spec = COLLECTIONS.find((c) => c.slug === slug);
  if (!spec) throw new Error(`Unknown collection ${slug}; known: ${COLLECTIONS.map((c) => c.slug).join(', ')}`);
  return spec;
}
