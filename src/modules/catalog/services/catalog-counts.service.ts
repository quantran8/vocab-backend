import { Injectable } from '@nestjs/common';
import { Clock } from '../../../common/clock';
import { addMinutes } from '../../../common/constants/time';
import { POLICY } from '../../../config/policy';
import { CountRow, withLearned } from '../domain/catalog-counts';
import { CatalogRepository } from '../repositories/catalog.repository';

/** Catalog counts. Totals are cached per locale in process memory; a learner's progress is always read live. */
@Injectable()
export class CatalogCountsService {
  // Keyed by supported locale, so it stays small. Holds the promise, so concurrent misses share one query.
  private readonly cache = new Map<string, { rows: Promise<CountRow[]>; expiresAt: Date }>();

  constructor(private readonly repository: CatalogRepository, private readonly clock: Clock) {}

  totals(locale: string): Promise<CountRow[]> {
    const now = this.clock.now();
    const hit = this.cache.get(locale);
    if (hit && hit.expiresAt > now) return hit.rows;
    const rows = this.repository.totals(locale);
    const entry = { rows, expiresAt: addMinutes(now, POLICY.catalog.totalsCacheMinutes) };
    this.cache.set(locale, entry);
    rows.catch(() => {
      if (this.cache.get(locale) === entry) this.cache.delete(locale);
    });
    return rows;
  }

  async forLearner(locale: string, userId: string) {
    const [totals, learned] = await Promise.all([this.totals(locale), this.repository.learned(locale, userId)]);
    return withLearned(totals, learned);
  }

  clear() {
    this.cache.clear();
  }
}
