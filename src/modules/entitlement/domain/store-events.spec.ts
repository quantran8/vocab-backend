import { ENTITLEMENT_STATUS } from '../../../common/constants/domain';
import { NOTIFICATION, type EntitlementUpdate } from './appstore';
import { PLAY_NOTIFICATION } from './playstore';
import { appStoreEvent, playStoreEvent, purchaseEvent } from './store-events';

const update = (over: Partial<EntitlementUpdate> = {}): EntitlementUpdate => ({
  productId: 'syll.premium.yearly', originalTransactionId: 'orig-1', environment: 'Production', status: ENTITLEMENT_STATUS.ACTIVE,
  expiresAt: new Date('2027-01-01'), autoRenew: true, signedAt: new Date('2026-12-01'), ...over,
});
const facts = { lifetime: false, introOffer: false };

describe('store events', () => {
  it('counts a purchase only for a new row that grants Premium', () => {
    expect(purchaseEvent('app_store', update(), true, facts)?.event).toBe('purchase_completed');
    expect(purchaseEvent('app_store', update(), false, facts)).toBeNull();
    expect(purchaseEvent('app_store', update({ status: ENTITLEMENT_STATUS.EXPIRED }), true, facts)).toBeNull();
  });

  it('maps App Store notifications', () => {
    expect(appStoreEvent(NOTIFICATION.SUBSCRIBED, 'RESUBSCRIBE', update(), false, facts)?.event).toBe('purchase_completed');
    expect(appStoreEvent(NOTIFICATION.SUBSCRIBED, 'INITIAL_BUY', update(), false, facts)).toBeNull();
    expect(appStoreEvent(NOTIFICATION.DID_RENEW, null, update(), false, facts)?.event).toBe('subscription_renewed');
    const cause = (type: string, subtype: string | null) => {
      const event = appStoreEvent(type, subtype, update({ status: ENTITLEMENT_STATUS.EXPIRED }), false, facts);
      return event?.event === 'subscription_ended' ? event.properties.cause : null;
    };
    expect(cause(NOTIFICATION.EXPIRED, 'VOLUNTARY')).toBe('expired');
    expect(cause(NOTIFICATION.EXPIRED, 'BILLING_RETRY')).toBe('billing');
    expect(cause(NOTIFICATION.REFUND, null)).toBe('refunded');
    expect(cause(NOTIFICATION.REVOKE, null)).toBe('revoked');
    expect(cause(NOTIFICATION.GRACE_PERIOD_EXPIRED, null)).toBeNull();
    expect(cause(NOTIFICATION.DID_CHANGE_RENEWAL_STATUS, null)).toBeNull();
  });

  it('maps Play notifications', () => {
    expect(playStoreEvent(PLAY_NOTIFICATION.PURCHASED, update(), true, false)?.event).toBe('purchase_completed');
    expect(playStoreEvent(PLAY_NOTIFICATION.PURCHASED, update(), false, false)).toBeNull();
    expect(playStoreEvent(PLAY_NOTIFICATION.RENEWED, update(), false, false)?.event).toBe('subscription_renewed');
    expect(playStoreEvent(PLAY_NOTIFICATION.RECOVERED, update(), false, false)?.event).toBe('subscription_renewed');
    expect(playStoreEvent(PLAY_NOTIFICATION.EXPIRED, update(), false, false)).toMatchObject({ properties: { cause: 'expired' } });
    expect(playStoreEvent(PLAY_NOTIFICATION.REVOKED, update(), false, false)).toMatchObject({ properties: { cause: 'revoked' } });
    expect(playStoreEvent(PLAY_NOTIFICATION.ON_HOLD, update(), false, false)).toBeNull();
    expect(playStoreEvent(null, update(), false, true)).toBeNull();
  });
});
