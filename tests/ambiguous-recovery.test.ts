import { describe, expect, it } from "vitest";
import { InMemoryActionRepository } from "../src/actions/action-repository.js";
import { DeliveryActionService } from "../src/actions/action-service.js";
import { AmbiguousActionRecoveryService } from "../src/actions/recovery-service.js";
import { TmsClient } from "../src/tms/tms-client.js";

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
    const service = new DeliveryActionService(repository, client);
    const unknown = await service.execute("DLV123", "REATEMPT", { date: "2026-12-22", slot: "morning" });
    expect(unknown.status).toBe("UNKNOWN");

    const recovery = new AmbiguousActionRecoveryService(
      repository,
      service,
      client,
      (shipment) => shipment.timeline?.some((event) => event.type === "REATTEMPT_SCHEDULED") ?? false
    );
    const resolved = await recovery.reconcile(unknown);

    expect(resolved.status).toBe("SUCCEEDED");
    expect(postCalls).toBe(1);
  });
});
