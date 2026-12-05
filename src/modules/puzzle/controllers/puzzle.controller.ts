import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { AuthUser, CurrentUser } from '../../../common/auth/auth.decorators';
import { ZodPipe } from '../../../common/http/zod.pipe';
import {
  CommitAttemptBody, commitAttemptSchema, PlacementBody, placementSchema, ReplayBody, replaySchema,
} from '../dto/puzzle.schemas';
import { PuzzleService } from '../services/puzzle.service';

@Controller('v1')
export class PuzzleController {
  constructor(private readonly puzzle: PuzzleService) {}

  @Get('me/puzzle')
  overview(@CurrentUser() user: AuthUser) {
    return this.puzzle.overview(user.id);
  }

  @Get('me/puzzle/collection')
  collection(@CurrentUser() user: AuthUser) {
    return this.puzzle.collection(user.id);
  }

  @Post('puzzle/turns')
  async openTurn(@CurrentUser() user: AuthUser, @Res({ passthrough: true }) reply: FastifyReply) {
    const { created, attempt } = await this.puzzle.openTurn(user.id);
    reply.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return attempt;
  }

  @Post('puzzle/turns/:turnId/replay')
  async replay(
    @CurrentUser() user: AuthUser,
    @Param('turnId', ParseUUIDPipe) turnId: string,
    @Body(new ZodPipe(replaySchema)) body: ReplayBody,
    @Res({ passthrough: true }) reply: FastifyReply,
  ) {
    const { created, attempt } = await this.puzzle.replay(user.id, turnId, body);
    reply.status(created ? HttpStatus.CREATED : HttpStatus.OK);
    return attempt;
  }

  @Post('puzzle/attempts/:attemptId/commit')
  @HttpCode(200)
  commit(
    @CurrentUser() user: AuthUser,
    @Param('attemptId', ParseUUIDPipe) attemptId: string,
    @Body(new ZodPipe(commitAttemptSchema, 'PUZZLE_INVALID_EVENTS')) body: CommitAttemptBody,
  ) {
    return this.puzzle.commit(user.id, attemptId, body);
  }

  @Post('puzzle/placements')
  @HttpCode(200)
  place(@CurrentUser() user: AuthUser, @Body(new ZodPipe(placementSchema)) body: PlacementBody) {
    return this.puzzle.place(user.id, body);
  }
}
