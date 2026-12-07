import { Injectable } from '@nestjs/common';
import { Clock } from '../../../common/clock';
import { POLICY } from '../../../config/policy';
import { yearReviewView } from '../domain/year-review';
import { YearReviewRepository } from '../repositories/year-review.repository';

type View = ReturnType<typeof yearReviewView>;

/** The year review, cached per learner until their local midnight. See docs/FRONTEND_FLOW.md §20. */
@Injectable()
export class YearReviewService {
  private readonly cache = new Map<string, { view: View; validUntilMs: number }>();

  constructor(private readonly repository: YearReviewRepository, private readonly clock: Clock) {}

  async review(userId: string, year: number | undefined) {
    const now = this.clock.now();
    const key = `${userId}:${year ?? ''}`;
    const hit = this.cache.get(key);
    if (hit && hit.validUntilMs > now.getTime()) return hit.view;

    const row = await this.repository.review(userId, year ?? null, now);
    if (!row) return null;
    const view = yearReviewView(row, now);
    this.cache.delete(key);
    if (this.cache.size >= POLICY.yearReview.cacheMaxEntries) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, { view, validUntilMs: row.validUntilMs });
    return view;
  }

  clear() {
    this.cache.clear();
  }
}
