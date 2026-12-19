/** Server-side product events; names and properties follow the iOS app's docs/ANALYTICS.md "Server-side events". */
export const ANALYTICS_EVENT = {
  SESSION_COMPLETED: 'session_completed',
  PURCHASE_COMPLETED: 'purchase_completed',
  SUBSCRIPTION_RENEWED: 'subscription_renewed',
  SUBSCRIPTION_ENDED: 'subscription_ended',
  CODE_REDEEMED: 'code_redeemed',
} as const;
export type AnalyticsEvent = (typeof ANALYTICS_EVENT)[keyof typeof ANALYTICS_EVENT];

export const ANALYTICS_STORE = { APP_STORE: 'app_store', GOOGLE_PLAY: 'google_play' } as const;
export type AnalyticsStore = (typeof ANALYTICS_STORE)[keyof typeof ANALYTICS_STORE];

export const SUBSCRIPTION_END_CAUSE = { EXPIRED: 'expired', BILLING: 'billing', REFUNDED: 'refunded', REVOKED: 'revoked' } as const;
export type SubscriptionEndCause = (typeof SUBSCRIPTION_END_CAUSE)[keyof typeof SUBSCRIPTION_END_CAUSE];

export const SESSION_MILESTONE = { WORDS: 'words', COLLECTION: 'collection', TIER: 'tier' } as const;
export type SessionMilestone = (typeof SESSION_MILESTONE)[keyof typeof SESSION_MILESTONE];

/** Header the apps send with their platform; any other value is ignored. */
export const CLIENT_PLATFORM_HEADER = 'x-client-platform';
export const CLIENT_PLATFORM = { IOS: 'ios', ANDROID: 'android' } as const;
export type ClientPlatform = (typeof CLIENT_PLATFORM)[keyof typeof CLIENT_PLATFORM];

export function clientPlatform(header: string | string[] | undefined): ClientPlatform | undefined {
  const value = (Array.isArray(header) ? header[0] : header)?.trim().toLowerCase();
  return Object.values(CLIENT_PLATFORM).find((p) => p === value);
}
