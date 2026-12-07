import { Controller, Get, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser } from '../../../common/auth/auth.decorators';
import { ApiError } from '../../../common/http/api-error';
import { ZodPipe } from '../../../common/http/zod.pipe';
import { YearReviewService } from '../services/year-review.service';

const querySchema = z.object({ year: z.coerce.number().int().min(2000).max(2100).optional() });

@Controller('v1/me/year-review')
export class YearReviewController {
  constructor(private readonly reviews: YearReviewService) {}

  @Get()
  async get(@CurrentUser() user: AuthUser, @Query(new ZodPipe(querySchema)) query: z.infer<typeof querySchema>) {
    const view = await this.reviews.review(user.id, query.year);
    if (!view) throw new ApiError('NOT_FOUND', 'Settings not found');
    return view;
  }
}
