/** Exponential retry delay per key. */
export class Backoff {
  private readonly entries = new Map<string, { failures: number; until: number }>();

  constructor(private readonly policy: { baseMs: number; maxMs: number }) {}

  failed(key: string, now: Date) {
    const failures = (this.entries.get(key)?.failures ?? 0) + 1;
    const delay = Math.min(this.policy.baseMs * 2 ** (failures - 1), this.policy.maxMs);
    this.entries.set(key, { failures, until: now.getTime() + delay });
  }

  succeeded(key: string) {
    this.entries.delete(key);
  }

  blocked(now: Date) {
    return [...this.entries].filter(([, { until }]) => until > now.getTime()).map(([key]) => key);
  }
}
