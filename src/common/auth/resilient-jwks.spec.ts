import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, jwtVerify, SignJWT } from 'jose';
import { resilientJwks } from './resilient-jwks';

const CACHE_MS = 20;
const UNAVAILABLE = { code: 'AUTH_PROVIDER_UNAVAILABLE' };

describe('resilientJwks', () => {
  let server: Server;
  let up: boolean;
  let requests: number;
  let url: URL;
  let sign: (kid?: string) => Promise<string>;

  beforeAll(async () => {
    const { publicKey, privateKey } = await generateKeyPair('ES256');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'k1', alg: 'ES256' };
    sign = (kid = 'k1') => new SignJWT({}).setProtectedHeader({ alg: 'ES256', kid }).setSubject('u').setExpirationTime('1h').sign(privateKey);
    server = createServer((_, res) => {
      requests += 1;
      res.statusCode = up ? 200 : 503;
      res.setHeader('content-type', 'application/json');
      res.end(up ? JSON.stringify({ keys: [jwk] }) : '');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  });
  afterAll(() => server.close());
  beforeEach(() => {
    up = true;
    requests = 0;
  });

  it('keeps accepting tokens with the last known keys during an outage, without hammering the provider', async () => {
    const keys = resilientJwks(url, { cacheMaxAge: CACHE_MS });
    await jwtVerify(await sign(), keys);
    up = false;
    await new Promise((resolve) => setTimeout(resolve, CACHE_MS * 2));
    for (let i = 0; i < 3; i += 1) expect((await jwtVerify(await sign(), keys)).payload.sub).toBe('u');
    expect(requests).toBe(2);
    await expect(jwtVerify(await sign('rotated'), keys)).rejects.toMatchObject(UNAVAILABLE);
  });

  it('reports an outage, not a bad token, before any key was fetched, and recovers at once', async () => {
    const keys = resilientJwks(url);
    up = false;
    await expect(jwtVerify(await sign(), keys)).rejects.toMatchObject(UNAVAILABLE);
    up = true;
    expect((await jwtVerify(await sign(), keys)).payload.sub).toBe('u');
  });

  it('still rejects an unknown key while the provider answers', async () => {
    await expect(jwtVerify(await sign('forged'), resilientJwks(url))).rejects.toMatchObject({ code: 'ERR_JWKS_NO_MATCHING_KEY' });
  });
});
