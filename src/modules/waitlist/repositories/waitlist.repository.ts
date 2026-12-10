import { Inject, Injectable } from '@nestjs/common';
import { DB, Db } from '../../../db/db';
import { waitlistSignups } from '../../../db/schema';
import { JoinWaitlist } from '../dto/waitlist.schemas';

@Injectable()
export class WaitlistRepository {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Keeps the first signup of an email, so its attribution stays first-touch. */
  async join(body: JoinWaitlist) {
    await this.db.insert(waitlistSignups).values({
      email: body.email,
      locale: body.locale ?? null,
      platform: body.platform ?? null,
      utmSource: body.utm?.source ?? null,
      utmMedium: body.utm?.medium ?? null,
      utmCampaign: body.utm?.campaign ?? null,
      utmTerm: body.utm?.term ?? null,
      utmContent: body.utm?.content ?? null,
      referrer: body.referrer ?? null,
    }).onConflictDoNothing({ target: waitlistSignups.email });
  }
}
