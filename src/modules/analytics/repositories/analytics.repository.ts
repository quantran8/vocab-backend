import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { DB, Db } from '../../../db/db';
import { userSettings } from '../../../db/schema';

@Injectable()
export class AnalyticsRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** The learner's "Share usage data" answer; null when never answered. One primary-key read. */
  async shareUsageData(userId: string): Promise<boolean | null> {
    const [row] = await this.db.select({ share: userSettings.shareUsageData }).from(userSettings).where(eq(userSettings.userId, userId));
    return row?.share ?? null;
  }
}
