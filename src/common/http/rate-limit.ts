import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { POLICY } from '../../config/policy';
import { Clock } from '../clock';
import { RateLimitBucket } from '../constants/domain';
import { MS_PER_SECOND } from '../constants/time';
import { ApiError } from './api-error';

const RATE_LIMIT = 'rateLimit';
const MAX_ENTRIES = 50_000;

export const RateLimit = (bucket: RateLimitBucket) => SetMetadata(RATE_LIMIT, bucket);

/** Fixed window per bucket and client IP, in process memory: one API instance runs in production. */
@Injectable()
export class RateLimiter {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();

  constructor(private readonly clock: Clock) {}

  /** Seconds until the window resets when the request is over the limit, otherwise null. */
  hit(bucket: RateLimitBucket, ip: string) {
    const { max, windowSeconds } = POLICY.rateLimit[bucket];
    const now = this.clock.now().getTime();
    const key = `${bucket}|${ip}`;
    let window = this.windows.get(key);
    if (!window || window.resetAt <= now) {
      if (this.windows.size >= MAX_ENTRIES) this.prune(now);
      window = { count: 0, resetAt: now + windowSeconds * MS_PER_SECOND };
      this.windows.set(key, window);
    }
    window.count += 1;
    return window.count > max ? Math.ceil((window.resetAt - now) / MS_PER_SECOND) : null;
  }

  clear() {
    this.windows.clear();
  }

  private prune(now: number) {
    for (const [key, window] of this.windows) if (window.resetAt <= now) this.windows.delete(key);
    if (this.windows.size >= MAX_ENTRIES) this.windows.clear();
  }
}

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly limiter: RateLimiter) {}

  canActivate(context: ExecutionContext) {
    const bucket = this.reflector.getAllAndOverride<RateLimitBucket | undefined>(RATE_LIMIT, [context.getHandler(), context.getClass()]);
    if (!bucket) return true;
    const http = context.switchToHttp();
    const retryAfter = this.limiter.hit(bucket, http.getRequest<FastifyRequest>().ip);
    if (retryAfter === null) return true;
    http.getResponse<FastifyReply>().header('retry-after', String(retryAfter));
    throw new ApiError('RATE_LIMITED', 'Too many requests', { retryAfterSeconds: retryAfter });
  }
}
