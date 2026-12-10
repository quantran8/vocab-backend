import { z } from 'zod';
import { WAITLIST_PLATFORMS } from '../../../common/constants/domain';

const UTM_MAX = 100;
const REFERRER_MAX = 255;

// Attribution is cut to size instead of refused: a long campaign tag must never cost a signup.
const clipped = (max: number) => z.string().trim().transform((v) => v.slice(0, max) || undefined).optional();

export const joinWaitlistSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  locale: z.string().trim().max(16).regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/).optional(),
  platform: z.enum(WAITLIST_PLATFORMS).optional(),
  utm: z.object({
    source: clipped(UTM_MAX), medium: clipped(UTM_MAX), campaign: clipped(UTM_MAX), term: clipped(UTM_MAX), content: clipped(UTM_MAX),
  }).optional(),
  referrer: clipped(REFERRER_MAX),
  // Honeypot: a hidden field people never fill.
  website: z.string().optional(),
});

export type JoinWaitlist = z.infer<typeof joinWaitlistSchema>;
