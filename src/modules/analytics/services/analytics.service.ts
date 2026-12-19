import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { PostHog } from 'posthog-node';
import { AnalyticsEvent } from '../../../common/constants/analytics';
import { AppConfig } from '../../../config/app-config';
import { AnalyticsRepository } from '../repositories/analytics.repository';

export type AnalyticsProperties = Record<string, string | number | boolean | null | undefined>;

/** The part of the PostHog client the service uses. */
export interface AnalyticsClient {
  capture(message: { distinctId: string; event: string; properties?: Record<string, unknown> }): void;
  shutdown(): Promise<void>;
}

/** Null when POSTHOG_KEY is empty: nothing is created and nothing is sent. */
export const ANALYTICS_CLIENT = Symbol('ANALYTICS_CLIENT');

const logger = new Logger('Analytics');

export function createAnalyticsClient(config: AppConfig): AnalyticsClient | null {
  if (!config.posthogKey) return null;
  const client = new PostHog(config.posthogKey, {
    host: config.posthogHost,
    flushAt: 20,
    flushInterval: 10_000,
    // Library retries are safe: every event carries its own uuid, which PostHog de-duplicates.
    // The server's IP says nothing about the learner.
    disableGeoip: true,
  });
  client.on('error', (error: unknown) => logger.warn(`PostHog: ${error instanceof Error ? error.message : String(error)}`));
  return client;
}

/**
 * Server-side product events for learners who chose "Share usage data" (`user_settings.share_usage_data` true).
 * Fire-and-forget: never awaited by a request, never throws, and called only after the write committed.
 */
@Injectable()
export class AnalyticsService implements OnApplicationShutdown {
  constructor(
    @Inject(ANALYTICS_CLIENT) private readonly client: AnalyticsClient | null,
    private readonly repository: AnalyticsRepository,
  ) {}

  get enabled() {
    return this.client !== null;
  }

  /** Sends when the caller already read the learner's consent. */
  capture(userId: string, event: AnalyticsEvent, properties: AnalyticsProperties, shareUsageData: boolean | null | undefined) {
    if (!this.client || shareUsageData !== true) return;
    try {
      this.client.capture({ distinctId: userId, event, properties: definedOnly(properties) });
    } catch (error) {
      logger.warn(`Dropped ${event}: ${(error as Error).message}`);
    }
  }

  /** Reads the consent first (one primary-key read, only while enabled), then sends. */
  captureForUser(userId: string, event: AnalyticsEvent, properties: AnalyticsProperties = {}): Promise<void> {
    if (!this.client) return Promise.resolve();
    return this.repository.shareUsageData(userId)
      .then((consent) => this.capture(userId, event, properties, consent))
      .catch((error: Error) => logger.warn(`Dropped ${event}: ${error.message}`));
  }

  async onApplicationShutdown() {
    try {
      await this.client?.shutdown();
    } catch (error) {
      logger.warn(`PostHog shutdown: ${(error as Error).message}`);
    }
  }
}

function definedOnly(properties: AnalyticsProperties) {
  return Object.fromEntries(Object.entries(properties).filter(([, v]) => v !== undefined));
}
