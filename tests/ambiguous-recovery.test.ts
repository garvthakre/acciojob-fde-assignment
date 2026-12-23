import { describe, expect, it } from "vitest";
import { InMemoryActionRepository } from "../src/actions/action-repository.js";
import { DeliveryActionService } from "../src/actions/action-service.js";
import { AmbiguousActionRecoveryService, defaultShipmentEvidenceMatcher } from "../src/actions/recovery-service.js";
import { TmsClient } from "../src/tms/tms-client.js";

const fixedNow = new Date("2026-12-22T09:00:00.000Z");

describe("ambiguous write recovery", () => {
  it("reads shipment evidence before it ever resubmits a write", async () => {
    let postCalls = 0;
    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input);
      if ((init?.method ?? "GET") === "POST") {
        postCalls += 1;
        throw new TypeError("connection ended after write");
      }
      if (url.includes("/v1/shipments/")) {
        return new Response(JSON.stringify({ awb: "DLV123", timeline: [{ type: "REATTEMPT_SCHEDULED" }] }));
      }
      throw new Error("Unexpected request");
    };
    const client = new TmsClient({
      baseUrl: "https://sandbox.example.test",
      apiKey: "key",
      fetchFn,
      maxAttempts: 1
    });
    const repository = new InMemoryActionRepository();
    const service = new DeliveryActionService(repository, client, () => fixedNow);
    const unknown = await service.execute("DLV123", "REATEMPT", { date: "2026-12-22", slot: "morning" });
    expect(unknown.status).toBe("UNKNOWN");

    const recovery = new AmbiguousActionRecoveryService(repository, service, client, defaultShipmentEvidenceMatcher);
    const resolved = await recovery.reconcile(unknown);

    expect(resolved.status).toBe("SUCCEEDED");
    expect(postCalls).toBe(1);
  });

  it("resubmits with the exact same idempotency key when shipment has no matching evidence", async () => {
    const keys: string[] = [];
    let postCalls = 0;
    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input);
      if ((init?.method ?? "GET") === "POST") {
        postCalls += 1;
        keys.push(new Headers(init?.headers).get("Idempotency-Key") ?? "");
        if (postCalls === 1) throw new TypeError("connection ended after write");
        return new Response(JSON.stringify({ scheduled: true }), { status: 200 });
      }
      if (url.includes("/v1/shipments/")) {
        return new Response(JSON.stringify({ awb: "DLV123", timeline: [{ type: "NDR_CREATED" }] }));
      }
      throw new Error("Unexpected request");
    };
    const client = new TmsClient({ baseUrl: "https://sandbox.example.test", apiKey: "key", fetchFn, maxAttempts: 1 });
    const repository = new InMemoryActionRepository();
    const service = new DeliveryActionService(repository, client, () => fixedNow);
    const unknown = await service.execute("DLV123", "REATEMPT", { date: "2026-12-22", slot: "evening" });
    expect(unknown.status).toBe("UNKNOWN");

    const recovery = new AmbiguousActionRecoveryService(repository, service, client, defaultShipmentEvidenceMatcher);
    const resolved = await recovery.reconcile(unknown);

    expect(resolved.status).toBe("SUCCEEDED");
    expect(postCalls).toBe(2);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).toBe(unknown.idempotencyKey);
  });

  it("matches verified live TMS sandbox event shapes and rejects mismatched reattempts", () => {
    const baseAction = {
      id: "act-1",
      awb: "DLV123",
      idempotencyKey: "k-1",
      status: "UNKNOWN" as const,
      attempts: 1,
      tmsResponse: null,
      lastError: null,
      createdAt: fixedNow,
      updatedAt: fixedNow
    };

    expect(defaultShipmentEvidenceMatcher(
      {
        awb: "DLV123",
        status: "REATTEMPT_SCHEDULED",
        next_attempt: { date: "2026-12-24", slot: "morning" },
        timeline: [{ at: "2026-12-22T09:01:00.000Z", event: "REATTEMPT_SCHEDULED", detail: "2026-12-24 morning: confirmed" }]
      },
      { ...baseAction, type: "REATEMPT", canonicalPayload: JSON.stringify({ date: "2026-12-24", slot: "morning" }) }
    )).toBe(true);

    expect(defaultShipmentEvidenceMatcher(
      {
        awb: "DLV123",
        status: "REATTEMPT_SCHEDULED",
        next_attempt: { date: "2026-12-25", slot: "evening" },
        timeline: [{ at: "2026-12-22T09:01:00.000Z", event: "REATTEMPT_SCHEDULED", detail: "2026-12-25 evening: old" }]
      },
      { ...baseAction, type: "REATEMPT", canonicalPayload: JSON.stringify({ date: "2026-12-24", slot: "morning" }) }
    )).toBe(false);

    expect(defaultShipmentEvidenceMatcher(
      {
        awb: "DLV123",
        payment_mode: "PREPAID_PENDING",
        timeline: [{ at: "2026-12-22T09:01:00.000Z", event: "PAYMENT_LINK_SENT", detail: "https://pay.dellivery.example/DLV123" }]
      },
      { ...baseAction, type: "PREPAID", canonicalPayload: JSON.stringify({ mode: "prepaid" }) }
    )).toBe(true);

    expect(defaultShipmentEvidenceMatcher(
      {
        awb: "DLV123",
        opted_out: true,
        timeline: [{ at: "2026-12-22T09:01:00.000Z", event: "CUSTOMER_OPTED_OUT", detail: "" }]
      },
      { ...baseAction, type: "OPT_OUT", canonicalPayload: JSON.stringify({}) }
    )).toBe(true);
  });
});
