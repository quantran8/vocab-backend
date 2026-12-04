import { createHarness, Harness } from './support/app';

describe('Auth', () => {
  let h: Harness;
  const post = (path: string, body: object) => h.http().post(`/v1/auth/${path}`).send(body);

  beforeAll(async () => { h = await createHarness(); });
  afterAll(() => h.close());

  it('signs up and returns a session, normalizing the email', async () => {
    const { body } = await post('signup', { email: ' New@Example.com ', password: 'correct-horse-1' }).expect(201);
    expect(body).toEqual({
      confirmationRequired: false,
      session: { accessToken: 'access-new@example.com', refreshToken: 'refresh-new@example.com', expiresIn: 3600, user: { id: 'uid-new@example.com', email: 'new@example.com' } },
    });
  });

  it('signup without a session means email confirmation is pending', async () => {
    const { body } = await post('signup', { email: 'confirm@example.com', password: 'correct-horse-1' }).expect(201);
    expect(body).toEqual({ session: null, confirmationRequired: true });
  });

  it('rejects a duplicate email with 409', async () => {
    const { body } = await post('signup', { email: 'taken@example.com', password: 'correct-horse-1' }).expect(409);
    expect(body.code).toBe('EMAIL_ALREADY_REGISTERED');
  });

  it('rejects malformed input with 400', async () => {
    await post('signup', { email: 'not-an-email', password: 'correct-horse-1' }).expect(400);
    await post('login', { email: 'a@example.com', password: 'short' }).expect(400);
    await post('login', { email: 'a@example.com', password: 'correct-horse', extra: 1 }).expect(400);
  });

  it('requires a new password to have a letter and a number', async () => {
    await post('signup', { email: 'rules@example.com', password: 'correct-horse' }).expect(400);
    await post('signup', { email: 'rules@example.com', password: '12345678' }).expect(400);
  });

  it('logs in with email and password', async () => {
    const { body } = await post('login', { email: 'a@example.com', password: 'correct-horse' }).expect(200);
    expect(body.accessToken).toBe('access-a@example.com');
  });

  it('rejects wrong credentials with 401', async () => {
    const { body } = await post('login', { email: 'a@example.com', password: 'wrong-password' }).expect(401);
    expect(body.code).toBe('UNAUTHORIZED');
  });

  it('logs in with a Google ID token', async () => {
    const { body } = await post('google', { idToken: 'good-id-token' }).expect(200);
    expect(body.user.email).toBe('g@example.com');
    await post('google', { idToken: 'bad' }).expect(401);
  });

  it('sends Sign in with Apple web results back to the Android app', async () => {
    const res = await h.http().post('/v1/auth/apple/callback').type('form')
      .send({ id_token: 'apple-token', state: 's1', code: 'c1', user: '{"email":"x@privaterelay.appleid.com"}' })
      .expect(303);
    expect(res.headers.location).toBe('intent://callback?id_token=apple-token&state=s1#Intent;package=com.syll;scheme=syll-apple;end');

    const cancelled = await h.http().post('/v1/auth/apple/callback').type('form').send({ error: 'user_cancelled_authorize', state: 's2' }).expect(303);
    expect(cancelled.headers.location).toBe('intent://callback?state=s2&error=user_cancelled_authorize#Intent;package=com.syll;scheme=syll-apple;end');
  });

  it('hands over a live session when the password changes, as the provider ends the old one', async () => {
    h.authUsers.push({ id: 'pw-1', email: 'a@example.com' });
    const change = async (currentPassword: string) =>
      h.http().put('/v1/me/password').set('Authorization', `Bearer ${await h.token('pw-1')}`).send({ currentPassword, newPassword: 'new-horse-1' });
    expect((await change('wrong-horse')).body.code).toBe('WRONG_PASSWORD');
    expect((await change('correct-horse')).body).toEqual({
      changed: true, session: { accessToken: 'access-a@example.com', refreshToken: 'refresh-a@example.com', expiresIn: 3600, user: { id: 'uid-a@example.com', email: 'a@example.com' } },
    });
  });

  it('refreshes a session', async () => {
    await post('refresh', { refreshToken: 'refresh-a@example.com' }).expect(200);
    await post('refresh', { refreshToken: 'stale' }).expect(401);
  });
});
