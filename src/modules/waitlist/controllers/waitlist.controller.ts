import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { Public } from '../../../common/auth/auth.decorators';
import { RATE_LIMIT_BUCKET } from '../../../common/constants/domain';
import { RateLimit } from '../../../common/http/rate-limit';
import { ZodPipe } from '../../../common/http/zod.pipe';
import { JoinWaitlist, joinWaitlistSchema } from '../dto/waitlist.schemas';
import { WaitlistRepository } from '../repositories/waitlist.repository';

const HTTP_ACCEPTED = 202;

@Public()
@RateLimit(RATE_LIMIT_BUCKET.WAITLIST)
@Controller('v1/public/waitlist')
export class WaitlistController {
  constructor(private readonly waitlist: WaitlistRepository) {}

  // The same answer for a new, a known and a bot email, so the route never tells who signed up.
  @Post()
  @HttpCode(HTTP_ACCEPTED)
  async join(@Body(new ZodPipe(joinWaitlistSchema)) body: JoinWaitlist) {
    if (!body.website) await this.waitlist.join(body);
    return { status: 'joined' };
  }
}
