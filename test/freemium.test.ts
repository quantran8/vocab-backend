import { eq } from 'drizzle-orm';
import { CONTENT_STATUS, TEMPLATE } from '../src/common/constants/domain';
import { appStoreNotifications, limitOffers, redeemCodes, speechUsage, topics, userEntitlements } from '../src/db/schema';
import { CAPS, createHarness, Harness, seedWord } from './support/app';
import { answers, tasksOf } from './support/driver';
import { seedSenses } from './support/senses';

const words = (n: number, from = 0) => Array.from({ length: n }, (_, i) => seedWord(i + from));
const DAY = 86_400_000;
const PRODUCT = 'syll.premium.monthly';
const BUNDLE = 'com.visiongroup.syll';

// Xcode StoreKit-testing payloads are decoded without a signature check when APPSTORE_ALLOW_XCODE is on.
const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
const jws = (payload: object) => `${b64({ alg: 'ES256', typ: 'JWT' })}.${b64(payload)}.c2ln`;

const FLAGS = { REDEEM_ENABLED: 'true', APPSTORE_ALLOW_XCODE: 'true', FREE_MAX_TOPICS: '2', FREE_MAX_NEW_WORDS: '3', SPEECH_MONTHLY_MINUTES: '1' };

describe('freemium', () => {
  let h: Harness;
  let auth: string;
  let userId: string;

  const api = (method: 'get' | 'post' | 'put', path: string, token = auth) => h.http()[method](path).set('Authorization', `Bearer ${token}`);
  const me = async (token = auth) => (await api('get', '/v1/me', token).expect(200)).body;
  const plan = async () => (await api('post', '/v1/sessions/plan').send({ mode: 'daily', capabilities: CAPS }).expect(200)).body;
  const transaction = (over: object = {}) => ({
    transactionId: 't-1', originalTransactionId: 'orig-1', bundleId: BUNDLE, productId: PRODUCT, environment: 'Xcode',
    expiresDate: h.clock.now().getTime() + 30 * DAY, signedDate: h.clock.now().getTime(), appAccountToken: userId, ...over,
  });
  const notify = (type: string, tx: object, uuid = crypto.randomUUID(), extra: object = {}, subtype?: string) =>
    h.http().post('/v1/appstore/notifications').send({
      signedPayload: jws({
        notificationType: type, subtype, notificationUUID: uuid, signedDate: h.clock.now().getTime(),
        data: { bundleId: BUNDLE, environment: 'Xcode', signedTransactionInfo: jws(tx), ...extra },
      }),
    });

  beforeAll(async () => {
    Object.assign(process.env, FLAGS);
    h = await createHarness({ freePlan: true });
  });
  afterAll(async () => {
    await h.close();
    for (const key of Object.keys(FLAGS)) delete process.env[key];
  });
  beforeEach(async () => {
    await h.reset();
    auth = await h.token('free-1');
    userId = (await me()).id;
  });

  async function onboard() {
    const seeded = await h.seed('topic-a', words(6));
    await api('put', '/v1/me/levels').send({ proficiencyLevel: 'B1' }).expect(200);
    return [seeded];
  }

  it('reports the free plan and the flags on /me', async () => {
    expect(await me()).toMatchObject({
      plan: { tier: 'free', premiumUntil: null, limits: { maxTopics: 2, maxNewWords: 3, newWordsUsed: 0 } },
      features: {
        freemiumEnabled: true, redeemEnabled: true, adEverySessions: 3,
        appStorePaywall: ['syll.premium.yearly', 'syll.premium.halfyear', 'syll.premium.monthly', 'syll.premium.lifetime'],
      },
      limitOffer: null,
    });
  });

  it('opens the limit offer for 48 hours once the free words run out, and only once', async () => {
    const [a] = await onboard();
    await api('put', '/v1/me/scope').send({ collectionId: a.collectionId, topicIds: [a.topicId] }).expect(200);
    const first = await plan();
    await api('post', `/v1/sessions/${first.sessionId}/commit`).send(answers(first)).expect(200);

    const startedAt = h.clock.now().getTime();
    const offer = { productId: 'syll.premium.yearly.welcome', expiresAt: new Date(startedAt + 48 * 3_600_000).toISOString() };
    expect((await me()).limitOffer).toEqual(offer);
    h.clock.advance(47);
    expect((await me()).limitOffer).toEqual(offer);
    h.clock.advance(1);
    expect((await me()).limitOffer).toBeNull();
    expect(await h.count(limitOffers)).toBe(1);
  });

  it('gives no limit offer to a learner who had Premium before', async () => {
    const [a] = await onboard();
    await api('put', '/v1/me/scope').send({ collectionId: a.collectionId, topicIds: [a.topicId] }).expect(200);
    await api('post', '/v1/me/subscriptions/appstore').send({ signedTransaction: jws(transaction({ expiresDate: h.clock.now().getTime() - DAY })) }).expect(200);
    const first = await plan();
    await api('post', `/v1/sessions/${first.sessionId}/commit`).send(answers(first)).expect(200);
    expect(await me()).toMatchObject({ plan: { tier: 'free', limits: { newWordsUsed: 3 } }, limitOffer: null });
  });

  it('tells onboarding before sign-up the free topic cap', async () => {
    const { body } = await h.http().get('/v1/public/catalog/collections').expect(200);
    expect(body.freeLimits).toEqual({ maxTopics: 2 });
  });

  it('refuses more topics than the free plan allows', async () => {
    const [a] = await onboard();
    const extra = await h.db.insert(topics).values(['b', 'c'].map((slug) => ({ collectionId: a.collectionId, slug, title: slug, status: CONTENT_STATUS.PUBLISHED })))
      .returning({ id: topics.id });
    const topicIds = [a.topicId, ...extra.map((t) => t.id)];
    const res = await api('put', '/v1/me/scope').send({ collectionId: a.collectionId, topicIds }).expect(403);
    expect(res.body.code).toBe('FREE_TOPIC_LIMIT');
    await api('put', '/v1/me/scope').send({ collectionId: a.collectionId, topicIds: topicIds.slice(0, 2) }).expect(200);
  });

  it('keeps a free learner in the first Collection chosen', async () => {
    const [a] = await onboard();
    const b = await h.seed('topic-b', words(2, 10));
    await api('put', '/v1/me/scope').send({ collectionId: a.collectionId, topicIds: [a.topicId] }).expect(200);
    const res = await api('put', '/v1/me/scope').send({ collectionId: b.collectionId, topicIds: [b.topicId] }).expect(403);
    expect(res.body).toMatchObject({ code: 'FREE_COLLECTION_LOCKED', details: { collectionId: a.collectionId } });
    await api('put', '/v1/me/scope').send({ collectionId: a.collectionId, topicIds: [a.topicId] }).expect(200);

    await api('post', '/v1/me/subscriptions/appstore').send({ signedTransaction: jws(transaction()) }).expect(200);
    await api('put', '/v1/me/scope').send({ collectionId: b.collectionId, topicIds: [b.topicId] }).expect(200);
  });

  it('stops new words at the free allowance and says why', async () => {
    const [a] = await onboard();
    await api('put', '/v1/me/scope').send({ collectionId: a.collectionId, topicIds: [a.topicId] }).expect(200);
    const first = await plan();
    expect(first.newWords).toEqual({ requested: 5, issued: 3, expansions: 0, withheldReason: 'free_limit' });
    await api('post', `/v1/sessions/${first.sessionId}/commit`).send(answers(first)).expect(200);

    expect((await me()).plan.limits.newWordsUsed).toBe(3);
    const home = (await api('get', '/v1/me/learn-home').expect(200)).body;
    expect(home.freeAllowance).toEqual({ used: 3, max: 3, remaining: 0 });
    expect(home.reviewLoad).toMatchObject({ effectiveNewPerSession: 0, newWordReason: 'free_limit' });
    expect((await plan()).newWords).toMatchObject({ issued: 0, withheldReason: 'free_limit' });
  });

  it('counts Words, not Meanings, and never withholds a further Meaning of a known Word', async () => {
    const [a] = await onboard();
    await api('put', '/v1/me/scope').send({ collectionId: a.collectionId, topicIds: [a.topicId] }).expect(200);
    // The learner's own Word goes first; its two Meanings count once.
    const run = await seedSenses(h, 'run', [{ text: 'chạy' }, { text: 'vận hành' }]);
    await api('post', '/v1/custom-words').send({ meaningId: run.meaningIds[0] }).expect(201);
    await api('put', '/v1/me/settings').send({ dailyNewWordGoal: 3 }).expect(200);
    const first = await plan();
    expect(first.newWords).toEqual({ requested: 3, issued: 3, expansions: 0, withheldReason: null });
    await api('post', `/v1/sessions/${first.sessionId}/commit`).send(answers(first)).expect(200);
    expect((await me()).plan.limits.newWordsUsed).toBe(3);

    // The allowance is used up, yet the Word already opened keeps teaching its other Meaning.
    await api('post', '/v1/custom-words').send({ meaningId: run.meaningIds[1] }).expect(201);
    const next = await plan();
    expect(next.newWords).toEqual({ requested: 3, issued: 0, expansions: 1, withheldReason: 'free_limit' });
    await api('post', `/v1/sessions/${next.sessionId}/commit`).send(answers(next)).expect(200);
    expect((await me()).plan.limits.newWordsUsed).toBe(3);
  });

  it('scores recordings on the server only for Premium', async () => {
    const [a] = await onboard();
    await api('put', '/v1/me/scope').send({ collectionId: a.collectionId, topicIds: [a.topicId] }).expect(200);
    await api('put', '/v1/me/settings').send({ dailyNewWordGoal: 1, dailySpeaking: true }).expect(200);
    const p = await plan();
    const recording = tasksOf(p).find((t) => t.template === TEMPLATE.RECORDING);
    expect(recording).toBeDefined();
    const assess = () => api('post', `/v1/sessions/${p.sessionId}/recording-assess`).field('taskId', recording.id)
      .attach('audio', Buffer.from('RIFF'), { filename: 'a.wav', contentType: 'audio/wav' });
    expect((await assess().expect(403)).body.code).toBe('PREMIUM_REQUIRED');

    await api('post', '/v1/me/subscriptions/appstore').send({ signedTransaction: jws(transaction()) }).expect(200);
    await assess().expect(200);
  });

  it('counts Premium speech against the monthly quota and stops at it', async () => {
    const [a] = await onboard();
    await api('put', '/v1/me/scope').send({ collectionId: a.collectionId, topicIds: [a.topicId] }).expect(200);
    await api('put', '/v1/me/settings').send({ dailyNewWordGoal: 1, dailySpeaking: true }).expect(200);
    expect((await me()).speechAllowance).toBeNull();
    await api('post', '/v1/me/subscriptions/appstore').send({ signedTransaction: jws(transaction()) }).expect(200);

    // Earlier this month, and last month (not counted).
    const now = h.clock.now();
    const lastMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
    await h.db.insert(speechUsage).values([{ userId, seconds: 58, usedAt: now }, { userId, seconds: 500, usedAt: lastMonth }]);
    expect((await me()).speechAllowance).toMatchObject({ usedSeconds: 58, limitSeconds: 60, remainingSeconds: 2 });

    const p = await plan();
    const recording = tasksOf(p).find((t) => t.template === TEMPLATE.RECORDING);
    const assess = () => api('post', `/v1/sessions/${p.sessionId}/recording-assess`).field('taskId', recording.id)
      .attach('audio', Buffer.from('RIFF'), { filename: 'a.wav', contentType: 'audio/wav' });
    await assess().expect(200);
    await assess().expect(200);
    const { body } = await assess().expect(429);
    expect(body).toMatchObject({ code: 'SPEECH_QUOTA_EXCEEDED', retryable: false });
    expect((await me()).speechAllowance).toMatchObject({ usedSeconds: 60, remainingSeconds: 0 });
  });

  describe('App Store', () => {
    it('syncs a purchase, lifts the limits, and keeps it with its first account', async () => {
      const { body } = await api('post', '/v1/me/subscriptions/appstore').send({ signedTransaction: jws(transaction()) }).expect(200);
      expect(body).toMatchObject({ tier: 'premium', source: 'appstore', productId: PRODUCT, limits: null });
      expect((await me()).plan.tier).toBe('premium');

      const other = await h.token('free-2');
      const res = await api('post', '/v1/me/subscriptions/appstore', other).send({ signedTransaction: jws(transaction()) }).expect(409);
      expect(res.body.code).toBe('APPSTORE_TRANSACTION_OWNED');
    });

    it('grants Premium for life from a non-consumable, until a refund', async () => {
      const once = transaction({ productId: 'syll.premium.lifetime', type: 'Non-Consumable', expiresDate: undefined, purchaseDate: h.clock.now().getTime() });
      const { body } = await api('post', '/v1/me/subscriptions/appstore').send({ signedTransaction: jws(once) }).expect(200);
      expect(body).toMatchObject({ tier: 'premium', lifetime: true, productId: 'syll.premium.lifetime', premiumUntil: '9999-12-31T00:00:00.000Z' });
      h.clock.advance(1);
      await notify('REFUND', { ...once, revocationDate: h.clock.now().getTime(), signedDate: h.clock.now().getTime() }).expect(200);
      expect((await me()).plan).toMatchObject({ tier: 'free', lifetime: false });
    });

    it('refuses other bundles, unknown products and unsigned production payloads', async () => {
      const sync = (tx: object) => api('post', '/v1/me/subscriptions/appstore').send({ signedTransaction: jws(tx) }).expect(422);
      await sync(transaction({ bundleId: 'other.app' }));
      await sync(transaction({ productId: 'other.product' }));
      await sync(transaction({ environment: 'Production' }));
    });

    it('applies renewals, expiry and refunds from notifications, once each', async () => {
      const uuid = crypto.randomUUID();
      await notify('SUBSCRIBED', transaction(), uuid).expect(200);
      expect((await me()).plan.tier).toBe('premium');
      expect((await notify('SUBSCRIBED', transaction(), uuid).expect(200)).body).toEqual({ applied: false });
      expect(await h.count(appStoreNotifications)).toBe(1);

      h.clock.advance(31 * 24);
      expect((await me()).plan.tier).toBe('free');
      await notify('DID_RENEW', transaction({ transactionId: 't-2', expiresDate: h.clock.now().getTime() + 30 * DAY, signedDate: h.clock.now().getTime() })).expect(200);
      expect((await me()).plan.tier).toBe('premium');

      h.clock.advance(1);
      await notify('REFUND', transaction({ transactionId: 't-2', revocationDate: h.clock.now().getTime(), signedDate: h.clock.now().getTime() })).expect(200);
      expect((await me()).plan.tier).toBe('free');
    });

    it('ignores a payload older than the one already applied', async () => {
      await notify('SUBSCRIBED', transaction()).expect(200);
      h.clock.advance(1);
      await notify('EXPIRED', transaction({ signedDate: h.clock.now().getTime() })).expect(200);
      await notify('DID_RENEW', transaction({ signedDate: h.clock.now().getTime() - 3_600_000 })).expect(200);
      expect((await h.first(userEntitlements)).status).toBe('expired');
    });

    describe('paid periods', () => {
      const at = (days: number) => h.clock.now().getTime() + days * DAY;
      const sync = (tx: object, token = auth) => api('post', '/v1/me/subscriptions/appstore', token).send({ signedTransaction: jws(tx) }).expect(200);
      const tier = async (token = auth) => (await me(token)).plan.tier;

      it('keeps the grace period when the device sends its lapsed transaction again', async () => {
        const lapsed = { purchaseDate: at(-31), expiresDate: at(-1) };
        const signedRenewalInfo = jws({ environment: 'Xcode', originalTransactionId: 'orig-1', autoRenewStatus: 1, gracePeriodExpiresDate: at(15), signedDate: at(0) });
        await notify('DID_FAIL_TO_RENEW', transaction(lapsed), undefined, { signedRenewalInfo }).expect(200);
        expect(await tier()).toBe('premium');
        h.clock.advance(1);
        await sync(transaction(lapsed));
        expect((await me()).plan).toMatchObject({ tier: 'premium', premiumUntil: new Date(at(15) - 3_600_000).toISOString() });
        await notify('GRACE_PERIOD_EXPIRED', transaction(lapsed)).expect(200);
        expect(await tier()).toBe('free');
      });

      it('a refund of an older period leaves the running one alone', async () => {
        const first = { transactionId: 't-1', purchaseDate: at(-35), expiresDate: at(-5) };
        const second = { transactionId: 't-2', purchaseDate: at(-5), expiresDate: at(25) };
        await notify('DID_RENEW', transaction(second)).expect(200);
        h.clock.advance(1);
        await notify('REFUND', transaction({ ...first, revocationDate: at(0), signedDate: at(0) })).expect(200);
        expect(await tier()).toBe('premium');
        await notify('REFUND', transaction({ ...second, revocationDate: at(0), signedDate: at(0) })).expect(200);
        expect(await tier()).toBe('free');
      });

      it('a newer period wins even when its payload was signed earlier', async () => {
        const signed = at(0);
        h.clock.advance(1);
        await notify('REFUND', transaction({ transactionId: 't-1', purchaseDate: at(-35), expiresDate: at(-5), revocationDate: at(0), signedDate: at(0) })).expect(200);
        await sync(transaction({ transactionId: 't-2', purchaseDate: at(-5), expiresDate: at(25), signedDate: signed }));
        expect(await tier()).toBe('premium');
      });

      it('a payload from before a refund buys nothing on a new account', async () => {
        const bought = transaction({ purchaseDate: at(0) });
        await sync(bought);
        h.clock.advance(1);
        await notify('REFUND', { ...bought, revocationDate: at(0), signedDate: at(0) }).expect(200);
        await h.db.delete(userEntitlements);
        const again = await h.token('free-again');
        await sync(bought, again);
        expect(await tier(again)).toBe('free');

        h.clock.advance(1);
        await notify('REFUND_REVERSED', { ...bought, signedDate: at(0) }).expect(200);
        expect(await tier(again)).toBe('premium');
      });
    });

    it('reports a new purchase once, then renewals and the end, only while the learner shares usage data', async () => {
      await api('put', '/v1/me/settings').send({ shareUsageData: true }).expect(200);
      const events = () => h.analytics.captured.map((c) => ({ event: c.event, ...c.properties }));
      const store = 'app_store';
      const product_id = PRODUCT;
      await api('post', '/v1/me/subscriptions/appstore').send({ signedTransaction: jws(transaction({ offerType: 1 })) }).expect(200);
      await api('post', '/v1/me/subscriptions/appstore').send({ signedTransaction: jws(transaction({ offerType: 1 })) }).expect(200);
      await notify('SUBSCRIBED', transaction()).expect(200);
      const renewal = crypto.randomUUID();
      h.clock.advance(1);
      await notify('DID_RENEW', transaction({ transactionId: 't-2', signedDate: h.clock.now().getTime() }), renewal).expect(200);
      await notify('DID_RENEW', transaction({ transactionId: 't-2', signedDate: h.clock.now().getTime() }), renewal).expect(200);
      h.clock.advance(1);
      await notify('EXPIRED', transaction({ transactionId: 't-2', signedDate: h.clock.now().getTime() }), undefined, {}, 'BILLING_RETRY').expect(200);
      await vi.waitFor(() => expect(events()).toEqual([
        { event: 'purchase_completed', store, product_id, intro_offer: true, lifetime: false },
        { event: 'subscription_renewed', store, product_id },
        { event: 'subscription_ended', store, product_id, cause: 'billing' },
      ]));
      expect(h.analytics.captured.every((c) => c.distinctId === userId)).toBe(true);

      h.analytics.captured.length = 0;
      await api('put', '/v1/me/settings').send({ shareUsageData: false }).expect(200);
      await api('post', '/v1/me/subscriptions/appstore').send({ signedTransaction: jws(transaction({ originalTransactionId: 'orig-2' })) }).expect(200);
      await api('put', '/v1/me/settings').send({ shareUsageData: true }).expect(200);
      await api('post', '/v1/me/subscriptions/appstore').send({ signedTransaction: jws(transaction({ originalTransactionId: 'orig-3' })) }).expect(200);
      // Each event waits on its own consent read; the later one landing means the earlier read has finished too.
      await vi.waitFor(() => expect(h.analytics.captured).toHaveLength(1));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(events()).toEqual([{ event: 'purchase_completed', store, product_id, intro_offer: false, lifetime: false }]);
    });

    it('records a notification for an account it cannot find', async () => {
      await notify('SUBSCRIBED', transaction({ appAccountToken: crypto.randomUUID() })).expect(200);
      expect(await h.count(userEntitlements)).toBe(0);
      expect(await h.count(appStoreNotifications)).toBe(1);
    });
  });

  describe('redeem codes', () => {
    let adminToken: string;
    beforeEach(async () => { adminToken = await h.token('admin-1', 'admin'); });
    const create = (body: object) => api('post', '/admin/redeem-codes', adminToken).send(body);
    const redeem = (code: string, token = auth) => api('post', '/v1/me/redeem', token).send({ code });

    it('reports a redeemed code to a learner sharing usage data', async () => {
      await create({ code: 'SHARE-7', durationDays: 7 }).expect(201);
      await api('put', '/v1/me/settings').send({ shareUsageData: true }).expect(200);
      await redeem('SHARE-7').expect(200);
      await vi.waitFor(() => expect(h.analytics.captured).toEqual([{ distinctId: userId, event: 'code_redeemed', properties: {} }]));
    });

    it('grants Premium for its days and stacks a second code', async () => {
      await create({ code: 'WELCOME-30', durationDays: 30, maxUses: 5 }).expect(201);
      await create({ code: 'bonus-7', durationDays: 7 }).expect(201);
      const first = (await redeem('welcome-30').expect(200)).body;
      expect(first).toMatchObject({ tier: 'premium', source: 'redeem', limits: null });
      expect(new Date(first.premiumUntil).getTime()).toBe(h.clock.now().getTime() + 30 * DAY);
      const second = (await redeem(' BONUS-7 ').expect(200)).body;
      expect(new Date(second.premiumUntil).getTime()).toBe(h.clock.now().getTime() + 37 * DAY);
    });

    it('refuses unknown, reused, used-up, expired and disabled codes', async () => {
      await create({ code: 'ONCE', durationDays: 7, maxUses: 1 }).expect(201);
      await create({ code: 'OLD-ONE', durationDays: 7, expiresAt: new Date(h.clock.now().getTime() - DAY).toISOString() }).expect(201);
      await create({ code: 'OFF-CODE', durationDays: 7 }).expect(201);
      await api('post', '/admin/redeem-codes/off-code/disable', adminToken).expect(200);

      expect((await redeem('NOPE').expect(422)).body.code).toBe('REDEEM_INVALID');
      await redeem('ONCE').expect(200);
      expect((await redeem('ONCE').expect(409)).body.code).toBe('REDEEM_ALREADY_USED');
      expect((await redeem('ONCE', await h.token('free-2')).expect(422)).body.code).toBe('REDEEM_EXHAUSTED');
      expect((await redeem('OLD-ONE').expect(422)).body.code).toBe('REDEEM_EXPIRED');
      expect((await redeem('OFF-CODE').expect(422)).body.code).toBe('REDEEM_INVALID');
      expect((await h.first(redeemCodes, eq(redeemCodes.code, 'ONCE'))).usedCount).toBe(1);
    });

    it('needs an admin to create codes', async () => {
      await api('post', '/admin/redeem-codes').send({ code: 'MINE', durationDays: 7 }).expect(403);
    });
  });
});
