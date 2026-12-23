import { describe, expect, it } from "vitest";
import { InMemoryActionRepository } from "../src/actions/action-repository.js";
import { DeliveryActionService } from "../src/actions/action-service.js";
import { TmsClient } from "../src/tms/tms-client.js";

const baseUrl = "https://sandbox.example.test";
const fixedNow = new Date("2026-12-22T09:00:00.000Z");

describe("TMS write safety", () => {
  it("reuses one idempotency key after a lost response", async () => {
    const receivedKeys: string[] = [];
    let calls = 0;
    const fetchFn: typeof fetch = async (_input, init) => {
      calls += 1;
      receivedKeys.push(new Headers(init?.headers).get("Idempotency-Key") ?? "");
      if (calls === 1) throw new TypeError("socket closed after upstream commit");
      return new Response(JSON.stringify({ scheduled: true }), { status: 200 });
    };
    const client = new TmsClient({
      baseUrl,
      apiKey: "tenant-key",
      fetchFn,
      maxAttempts: 2,
      sleeper: { sleep: async () => undefined },
      random: () => 0
    });
    const service = new DeliveryActionService(new InMemoryActionRepository(), client, () => fixedNow);

    const action = await service.execute("DLV123", "REATEMPT", {
      date: "2026-12-22",
      slot: "evening",
      note: "Customer confirmed"
    });

    expect(action.status).toBe("SUCCEEDED");
    expect(calls).toBe(2);
    expect(receivedKeys).toHaveLength(2);
    expect(receivedKeys[0]).toBe(receivedKeys[1]);
    expect(receivedKeys[0]).toHaveLength(64);
  });

  it("does not create a second write for an already successful action", async () => {
    let calls = 0;
    const fetchFn: typeof fetch = async () => {
      calls += 1;
      return new Response(JSON.stringify({ scheduled: true }), { status: 200 });
    };
    const client = new TmsClient({ baseUrl, apiKey: "tenant-key", fetchFn });
    const service = new DeliveryActionService(new InMemoryActionRepository(), client, () => fixedNow);
    const payload = { date: "2026-12-22", slot: "morning" as const };

    const first = await service.execute("DLV123", "REATEMPT", payload);
    const second = await service.execute("DLV123", "REATEMPT", payload);

    expect(first.id).toBe(second.id);
    expect(calls).toBe(1);
  });
});
