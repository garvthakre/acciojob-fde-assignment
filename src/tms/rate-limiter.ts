export interface Sleeper {
  sleep(milliseconds: number): Promise<void>;
}

export const systemSleeper: Sleeper = {
  sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))
};

/** A per-key sliding-window limiter. It deliberately reserves no global queue; each tenant is isolated. */
export class PerKeyRateLimiter {
  private readonly requestTimes = new Map<string, number[]>();

  constructor(
    private readonly maxRequests = 30,
    private readonly intervalMs = 60_000,
    private readonly now: () => number = Date.now,
    private readonly sleeper: Sleeper = systemSleeper
  ) {}

  async acquire(key: string): Promise<void> {
    while (true) {
      const now = this.now();
      const history = (this.requestTimes.get(key) ?? []).filter((time) => now - time < this.intervalMs);
      if (history.length < this.maxRequests) {
        history.push(now);
        this.requestTimes.set(key, history);
        return;
      }

      const waitFor = Math.max(1, this.intervalMs - (now - history[0]!));
      await this.sleeper.sleep(waitFor);
    }
  }
}
