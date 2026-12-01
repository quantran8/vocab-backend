import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, Public } from '../../../common/auth/auth.decorators';
import { RATE_LIMIT_BUCKET } from '../../../common/constants/domain';
import { RateLimit } from '../../../common/http/rate-limit';
import { ZodPipe } from '../../../common/http/zod.pipe';
import { PlacementSubmit, placementSubmitSchema, publicPlacementQuerySchema } from '../dto/placement.schemas';
import { PlacementService } from '../services/placement.service';

@Controller('v1/me/placement-test')
export class PlacementController {
  constructor(private readonly placement: PlacementService) {}

  @Get()
  test(@CurrentUser() user: AuthUser) {
    return this.placement.getTest(user.id);
  }

  @Post()
  @HttpCode(200)
  submit(@CurrentUser() user: AuthUser, @Body(new ZodPipe(placementSubmitSchema)) body: PlacementSubmit) {
    return this.placement.submit(user.id, body);
  }
}

/** Onboarding before sign-up: the same test, scored but never saved. The app sends the level once signed in. */
@Public()
@RateLimit(RATE_LIMIT_BUCKET.PUBLIC)
@Controller('v1/public/placement-test')
export class PublicPlacementController {
  constructor(private readonly placement: PlacementService) {}

  @Get()
  test(@Query(new ZodPipe(publicPlacementQuerySchema)) query: z.infer<typeof publicPlacementQuerySchema>) {
    return this.placement.questions(query.explanationLocale);
  }

  @Post('score')
  @HttpCode(200)
  score(@Body(new ZodPipe(placementSubmitSchema)) body: PlacementSubmit) {
    return this.placement.score(body);
  }
}
