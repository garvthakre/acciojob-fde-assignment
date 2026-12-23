import { describe, expect, it } from "vitest";
import { PerKeyRateLimiter } from "../src/tms/rate-limiter.js";
import { TmsClient } from "../src/tms/tms-client.js";

describe("TMS rate limits and backoff", () => {
  it("holds a tenant's third request until its sliding window has capacity", async () => {
    let now = 0;
    const waits: number[] = [];
    const limiter = new PerKeyRateLimiter(2, 1_000, () => now, {
      sleep: async (milliseconds) => {
        waits.push(milliseconds);
        now += milliseconds;
      }
    });

    await limiter.acquire("tenant-A");
    await limiter.acquire("tenant-A");
    await limiter.acquire("tenant-A");

    expect(waits).toEqual([1_000]);
  });

  it("honours Retry-After before retrying a throttled TMS read", async () => {
    let calls = 0;
    const waits: number[] = [];
    const client = new TmsClient({
      baseUrl: "https://sandbox.example.test",
      apiKey: "tenant-key",
      maxAttempts: 2,
      sleeper: { sleep: async (milliseconds) => void waits.push(milliseconds) },
      fetchFn: async () => {
        calls += 1;
        if (calls === 1) {
          return new Response(JSON.stringify({ error: "slow down" }), {
            status: 429,
            headers: { "Retry-After": "2" }
          });
        }
        return new Response(JSON.stringify({ awb: "DLV123" }), { status: 200 });
      }
    });

    await expect(client.getShipment("DLV123")).resolves.toMatchObject({ awb: "DLV123" });
    expect(waits).toEqual([2_000]);
  });

  it("reserves tenant capacity for high-priority customer writes over background sync", async () => {
    let now = 0;
    const waits: number[] = [];
    const limiter = new PerKeyRateLimiter(3, 1_000, () => now, {
      sleep: async (milliseconds) => {
        waits.push(milliseconds);
        now += milliseconds;
      }
    }, 2);

    await limiter.acquire("tenant-A", "background");
    await limiter.acquire("tenant-A", "background");
    // Interactive write still proceeds immediately using reserved capacity.
    await limiter.acquire("tenant-A", "high");
    expect(waits).toEqual([]);

    // Next background call waits until history shrinks below the background budget.
    await limiter.acquire("tenant-A", "background");
    expect(waits).toEqual([1_000]);
  });
});
