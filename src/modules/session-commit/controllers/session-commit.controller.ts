import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { CLIENT_PLATFORM_HEADER, clientPlatform } from '../../../common/constants/analytics';
import { PERCEIVED_LOADS } from '../../../common/constants/domain';
import { AuthUser, CurrentUser } from '../../../common/auth/auth.decorators';
import { ZodPipe } from '../../../common/http/zod.pipe';
import { CommitBody, commitBodySchema } from '../../practice-evaluator/events';
import { CommitService } from '../services/commit.service';

const feedbackSchema = z.strictObject({ load: z.enum(PERCEIVED_LOADS) });

@Controller('v1/sessions/:sessionId')
export class SessionCommitController {
  constructor(private readonly commits: CommitService) {}

  @Post('commit')
  @HttpCode(200)
  commit(
    @CurrentUser() user: AuthUser,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Body(new ZodPipe(commitBodySchema, 'INVALID_SUBMISSION')) body: CommitBody,
    @Headers(CLIENT_PLATFORM_HEADER) platform: string | undefined,
  ) {
    return this.commits.commit(user.id, sessionId, body, clientPlatform(platform));
  }

  @Post('feedback')
  @HttpCode(200)
  feedback(
    @CurrentUser() user: AuthUser,
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @Body(new ZodPipe(feedbackSchema)) body: z.infer<typeof feedbackSchema>,
  ) {
    return this.commits.feedback(user.id, sessionId, body.load);
  }

  @Get('commit-status')
  status(@CurrentUser() user: AuthUser, @Param('sessionId', ParseUUIDPipe) sessionId: string) {
    return this.commits.status(user.id, sessionId);
  }
}
