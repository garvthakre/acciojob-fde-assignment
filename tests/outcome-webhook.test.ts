import { describe, expect, it } from "vitest";
import { shipmentOutcomeEventSchema } from "../src/outcomes/types.js";
import { createApp } from "../src/app.js";

const validKey = Buffer.alloc(32, 9).toString("base64");
const webhookSecret = "delivery-outcome-secret-123";

describe("shipment outcome webhook", () => {
  it("accepts only well-formed final outcomes with an offset-aware timestamp", () => {
    const event = {
      source_event_id: "carrier-event-1",
      awb: "DLV123",
      ndr_id: "NDR123",
      outcome: "DELIVERED",
      occurred_at: "2026-12-26T12:30:00+05:30"
    };
    expect(shipmentOutcomeEventSchema.safeParse(event).success).toBe(true);
    expect(shipmentOutcomeEventSchema.safeParse({ ...event, outcome: "ATTEMPTED" }).success).toBe(false);
    expect(shipmentOutcomeEventSchema.safeParse({ ...event, occurred_at: "yesterday" }).success).toBe(false);
    expect(shipmentOutcomeEventSchema.safeParse({ ...event, unexpected: "PII" }).success).toBe(false);
  });

  it("fails closed when the secret is unset and rejects invalid credentials and payloads", async () => {
    const app = createApp({
      nodeEnv: "production",
      databaseUrl: "postgres://postgres:postgres@127.0.0.1:5432/unused",
      tmsBaseUrl: "https://sandbox.example.test",
      encryptionKey: validKey
    });
    try {
      const disabled = await app.inject({ method: "POST", url: "/api/webhooks/shipment-outcome", payload: {} });
      expect(disabled.statusCode).toBe(503);
    } finally {
      await app.close();
    }

    const configured = createApp({
      nodeEnv: "production",
      databaseUrl: "postgres://postgres:postgres@127.0.0.1:5432/unused",
      tmsBaseUrl: "https://sandbox.example.test",
      encryptionKey: validKey,
      deliveryOutcomeWebhookSecret: webhookSecret
    });
    try {
      const denied = await configured.inject({
        method: "POST",
        url: "/api/webhooks/shipment-outcome",
        headers: { "x-delivery-outcome-secret": "wrong-secret" },
        payload: {}
      });
      expect(denied.statusCode).toBe(401);

      const invalid = await configured.inject({
        method: "POST",
        url: "/api/webhooks/shipment-outcome",
        headers: { "x-delivery-outcome-secret": webhookSecret },
        payload: {
          source_event_id: "event-1",
          awb: "DLV123",
          ndr_id: "NDR123",
          outcome: "ATTEMPTED",
          occurred_at: "2026-12-26T12:30:00Z"
        }
      });
      expect(invalid.statusCode).toBe(400);
    } finally {
      await configured.close();
    }
  });
});
