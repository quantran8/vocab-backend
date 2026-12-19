import { clientPlatform } from '../../../common/constants/analytics';
import { AppConfig } from '../../../config/app-config';
import { AnalyticsRepository } from '../repositories/analytics.repository';
import { AnalyticsClient, AnalyticsService, createAnalyticsClient } from './analytics.service';

class RecordingClient implements AnalyticsClient {
  captured: { distinctId: string; event: string; properties?: Record<string, unknown> }[] = [];
  capture(message: { distinctId: string; event: string; properties?: Record<string, unknown> }) {
    this.captured.push(message);
  }
  async shutdown() {}
}

function consentDb(share: boolean | null) {
  const reads = { count: 0 };
  const db = { shareUsageData: async () => { reads.count += 1; return share; } } as unknown as AnalyticsRepository;
  return { db, reads };
}

describe('AnalyticsService', () => {
  it('creates no client without a key', () => {
    expect(createAnalyticsClient({ posthogKey: '', posthogHost: 'https://eu.i.posthog.com' } as AppConfig)).toBeNull();
  });

  it('creates a batching client with a key, and shuts it down cleanly', async () => {
    const client = createAnalyticsClient({ posthogKey: 'phc_test', posthogHost: 'https://eu.i.posthog.com' } as AppConfig);
    expect(client).not.toBeNull();
    await client!.shutdown();
  });

  it('sends nothing and reads nothing while disabled', async () => {
    const { db, reads } = consentDb(true);
    const service = new AnalyticsService(null, db);
    expect(service.enabled).toBe(false);
    service.capture('u-1', 'session_completed', { mode: 'daily' }, true);
    await service.captureForUser('u-1', 'code_redeemed');
    expect(reads.count).toBe(0);
  });

  it('sends only when the learner shares usage data, without undefined properties', () => {
    const client = new RecordingClient();
    const service = new AnalyticsService(client, consentDb(null).db);
    service.capture('u-1', 'session_completed', { mode: 'daily' }, null);
    service.capture('u-1', 'session_completed', { mode: 'daily' }, false);
    service.capture('u-1', 'session_completed', { mode: 'daily' }, undefined);
    expect(client.captured).toEqual([]);
    service.capture('u-1', 'session_completed', { mode: 'daily', milestone: undefined }, true);
    expect(client.captured).toEqual([{ distinctId: 'u-1', event: 'session_completed', properties: { mode: 'daily' } }]);
  });

  it.each([[true, 1], [false, 0], [null, 0]] as const)('reads the stored consent %s before sending', async (share, sent) => {
    const client = new RecordingClient();
    const { db, reads } = consentDb(share);
    await new AnalyticsService(client, db).captureForUser('u-1', 'code_redeemed');
    expect(reads.count).toBe(1);
    expect(client.captured).toHaveLength(sent);
  });

  it('never throws when the client or the read fails', async () => {
    const failing: AnalyticsClient = { capture: () => { throw new Error('down'); }, shutdown: () => Promise.reject(new Error('down')) };
    const broken = { shareUsageData: () => Promise.reject(new Error('db down')) } as unknown as AnalyticsRepository;
    const service = new AnalyticsService(failing, broken);
    expect(() => service.capture('u-1', 'session_completed', {}, true)).not.toThrow();
    await expect(service.captureForUser('u-1', 'code_redeemed')).resolves.toBeUndefined();
    await expect(service.onApplicationShutdown()).resolves.toBeUndefined();
  });

  it('reads the platform header: ios or android only', () => {
    expect(clientPlatform(' iOS ')).toBe('ios');
    expect(clientPlatform('android')).toBe('android');
    expect(clientPlatform('web')).toBeUndefined();
    expect(clientPlatform(undefined)).toBeUndefined();
  });
});
