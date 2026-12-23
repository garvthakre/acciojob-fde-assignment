export type RequestPriority = "high" | "background";

export interface Sleeper {
  sleep(milliseconds: number): Promise<void>;
}

export const systemSleeper: Sleeper = {
  sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))
};

/**
 * A per-key sliding-window limiter shared across requests in one process.
 * Reserves headroom (default: 10 req/min out of 30) so background polling and
 * recovery never starve interactive customer-confirmed writes.
 */
export class PerKeyRateLimiter {
  private readonly requestTimes = new Map<string, number[]>();

  constructor(
    private readonly maxRequests = 30,
    private readonly intervalMs = 60_000,
    private readonly now: () => number = Date.now,
    private readonly sleeper: Sleeper = systemSleeper,
    private readonly backgroundMaxRequests = Math.max(1, Math.floor(maxRequests * 2 / 3))
  ) {}

  async acquire(key: string, priority: RequestPriority = "high"): Promise<void> {
    const budget = priority === "background" ? this.backgroundMaxRequests : this.maxRequests;
    while (true) {
      const now = this.now();
      const history = (this.requestTimes.get(key) ?? []).filter((time) => now - time < this.intervalMs);
      if (history.length < budget) {
        history.push(now);
        this.requestTimes.set(key, history);
        return;
      }

      const oldestIndex = Math.max(0, history.length - budget);
      const waitFor = Math.max(1, this.intervalMs - (now - history[oldestIndex]!));
      await this.sleeper.sleep(waitFor);
    }
  }
}

/** Shared in-process limiter so per-request TmsClient instances enforce one budget per tenant key. */
export const sharedTmsRateLimiter = new PerKeyRateLimiter();
