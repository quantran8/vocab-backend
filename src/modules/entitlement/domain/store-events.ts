import { ANALYTICS_EVENT, ANALYTICS_STORE, AnalyticsStore, SUBSCRIPTION_END_CAUSE, SubscriptionEndCause } from '../../../common/constants/analytics';
import { ENTITLEMENT_STATUS } from '../../../common/constants/domain';
import { NOTIFICATION, type EntitlementUpdate } from './appstore';
import { PLAY_NOTIFICATION } from './playstore';

/** What a store change means for analytics: a new purchase, a renewal or the end of Premium. */
export type StoreEvent =
  | { event: typeof ANALYTICS_EVENT.PURCHASE_COMPLETED; properties: { store: AnalyticsStore; product_id: string; intro_offer?: boolean; lifetime: boolean } }
  | { event: typeof ANALYTICS_EVENT.SUBSCRIPTION_RENEWED; properties: { store: AnalyticsStore; product_id: string } }
  | { event: typeof ANALYTICS_EVENT.SUBSCRIPTION_ENDED; properties: { store: AnalyticsStore; product_id: string; cause: SubscriptionEndCause } };

const grants = (update: EntitlementUpdate) => update.status === ENTITLEMENT_STATUS.ACTIVE || update.status === ENTITLEMENT_STATUS.GRACE;

/** A purchase only when the stored row is new and grants Premium; a resent or synced-again transaction is not one. */
export function purchaseEvent(store: AnalyticsStore, update: EntitlementUpdate, inserted: boolean, extra: { lifetime: boolean; introOffer?: boolean }): StoreEvent | null {
  if (!inserted || !grants(update)) return null;
  return {
    event: ANALYTICS_EVENT.PURCHASE_COMPLETED,
    properties: { store, product_id: update.productId, intro_offer: extra.introOffer, lifetime: extra.lifetime },
  };
}

// An expired subscription that gave up on billing ends with EXPIRED / BILLING_RETRY; GRACE_PERIOD_EXPIRED comes before it, so it isn't counted.
const APPSTORE_ENDS: Record<string, SubscriptionEndCause> = {
  [NOTIFICATION.EXPIRED]: SUBSCRIPTION_END_CAUSE.EXPIRED,
  [NOTIFICATION.REFUND]: SUBSCRIPTION_END_CAUSE.REFUNDED,
  [NOTIFICATION.REVOKE]: SUBSCRIPTION_END_CAUSE.REVOKED,
};
const BILLING_RETRY = 'BILLING_RETRY';
const RESUBSCRIBE = 'RESUBSCRIBE';

/** The event an App Store notification applied to a stored subscription sends, if any. */
export function appStoreEvent(type: string, subtype: string | null, update: EntitlementUpdate, inserted: boolean, extra: { lifetime: boolean; introOffer: boolean }): StoreEvent | null {
  const store = ANALYTICS_STORE.APP_STORE;
  // A resubscription keeps its original transaction, so the row already exists.
  const purchase = purchaseEvent(store, update, inserted || (type === NOTIFICATION.SUBSCRIBED && subtype === RESUBSCRIBE), extra);
  if (purchase || inserted) return purchase;
  const product_id = update.productId;
  if (type === NOTIFICATION.DID_RENEW) return { event: ANALYTICS_EVENT.SUBSCRIPTION_RENEWED, properties: { store, product_id } };
  const cause = type === NOTIFICATION.EXPIRED && subtype === BILLING_RETRY ? SUBSCRIPTION_END_CAUSE.BILLING : APPSTORE_ENDS[type];
  return cause ? { event: ANALYTICS_EVENT.SUBSCRIPTION_ENDED, properties: { store, product_id, cause } } : null;
}

// ON_HOLD isn't counted: an unrecovered hold ends with EXPIRED, which would count it twice.
const PLAY_ENDS: Partial<Record<number, SubscriptionEndCause>> = {
  [PLAY_NOTIFICATION.EXPIRED]: SUBSCRIPTION_END_CAUSE.EXPIRED,
  [PLAY_NOTIFICATION.REVOKED]: SUBSCRIPTION_END_CAUSE.REVOKED,
};
const PLAY_RENEWALS = new Set<number>([PLAY_NOTIFICATION.RENEWED, PLAY_NOTIFICATION.RECOVERED]);

/** The event a Play subscription notification applied to a stored subscription sends, if any. */
export function playStoreEvent(type: number | null, update: EntitlementUpdate, inserted: boolean, lifetime: boolean): StoreEvent | null {
  const store = ANALYTICS_STORE.GOOGLE_PLAY;
  const purchase = purchaseEvent(store, update, inserted, { lifetime });
  if (purchase || inserted || type === null) return purchase;
  const product_id = update.productId;
  if (PLAY_RENEWALS.has(type)) return { event: ANALYTICS_EVENT.SUBSCRIPTION_RENEWED, properties: { store, product_id } };
  const cause = PLAY_ENDS[type];
  return cause ? { event: ANALYTICS_EVENT.SUBSCRIPTION_ENDED, properties: { store, product_id, cause } } : null;
}
