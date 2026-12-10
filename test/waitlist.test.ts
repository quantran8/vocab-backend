import { appUsers, waitlistSignups } from '../src/db/schema';
import { POLICY } from '../src/config/policy';
import { createHarness, Harness } from './support/app';

describe('pre-launch waitlist', () => {
  let h: Harness;
  const join = (body: object) => h.http().post('/v1/public/waitlist').send(body);

  beforeAll(async () => { h = await createHarness(); });
  afterAll(async () => { await h.close(); });
  beforeEach(async () => { await h.reset(); });

  it('stores a signup without a token, lowercased, with its attribution', async () => {
    const { body } = await join({
      email: '  Lan.Nguyen@Example.COM ', locale: 'vi', platform: 'android',
      utm: { source: 'facebook', medium: 'paid_social', campaign: 'prelaunch_vn' }, referrer: 'm.facebook.com',
    }).expect(202);
    expect(body).toEqual({ status: 'joined' });
    const row = await h.first(waitlistSignups);
    expect(row).toMatchObject({
      email: 'lan.nguyen@example.com', locale: 'vi', platform: 'android',
      utmSource: 'facebook', utmMedium: 'paid_social', utmCampaign: 'prelaunch_vn', utmTerm: null, referrer: 'm.facebook.com',
    });
    expect(await h.count(appUsers)).toBe(0);
  });

  it('answers a repeat the same way and keeps the first attribution', async () => {
    await join({ email: 'a@example.com', utm: { source: 'tiktok' } }).expect(202);
    const { body } = await join({ email: 'A@example.com', utm: { source: 'google' } }).expect(202);
    expect(body).toEqual({ status: 'joined' });
    expect(await h.count(waitlistSignups)).toBe(1);
    expect((await h.first(waitlistSignups)).utmSource).toBe('tiktok');
  });

  it('accepts a bot filling the honeypot but stores nothing', async () => {
    await join({ email: 'bot@example.com', website: 'http://spam.example' }).expect(202);
    expect(await h.count(waitlistSignups)).toBe(0);
  });

  it('cuts long attribution instead of refusing the signup', async () => {
    await join({ email: 'b@example.com', utm: { campaign: 'x'.repeat(300) }, referrer: 'r'.repeat(400) }).expect(202);
    const row = await h.first(waitlistSignups);
    expect(row.utmCampaign).toHaveLength(100);
    expect(row.referrer).toHaveLength(255);
  });

  it('refuses a malformed email, platform or locale', async () => {
    await join({ email: 'not-an-email' }).expect(400);
    await join({ email: 'c@example.com', platform: 'windows' }).expect(400);
    await join({ email: 'c@example.com', locale: '<script>' }).expect(400);
    expect(await h.count(waitlistSignups)).toBe(0);
  });

  it('limits signups per client', async () => {
    const { max } = POLICY.rateLimit.waitlist;
    for (let i = 0; i < max; i += 1) await join({ email: `u${i}@example.com` }).expect(202);
    const res = await join({ email: 'late@example.com' }).expect(429);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});
