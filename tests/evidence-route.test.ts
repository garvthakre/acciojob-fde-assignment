import { describe, expect, it } from "vitest";
import { Script } from "node:vm";
import { createApp } from "../src/app.js";
import { customerChatPage } from "../src/web/customer-chat-page.js";
import { opsConsolePage } from "../src/web/ops-console-page.js";

const encryptionKey = Buffer.alloc(32, 7).toString("base64");

describe("customer evidence route", () => {
  it("is mounted and rejects malformed conversation identifiers before database access", async () => {
    const app = createApp({
      nodeEnv: "test",
      databaseUrl: "postgres://postgres:postgres@127.0.0.1:5432/unused",
      tmsBaseUrl: "https://sandbox.example.test",
      encryptionKey
    });
    try {
      const response = await app.inject({ method: "GET", url: "/api/conversations/not-a-uuid/evidence" });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: "Invalid conversation ID" });

      const badReport = await app.inject({
        method: "POST",
        url: "/api/conversations/11111111-1111-4111-8111-111111111111/evidence-reports",
        payload: { fact_id: "courier_event", report_type: "INCORRECT" }
      });
      expect(badReport.statusCode).toBe(400);

      const chat = await app.inject({ method: "GET", url: "/chat/11111111-1111-4111-8111-111111111111" });
      expect(chat.statusCode).toBe(200);
      expect(chat.body).toContain("Delivery information on record");
      expect(chat.body).toContain("/evidence-reports");
      expect(chat.body).toContain("Flagged for the delivery team");
      const ops = opsConsolePage();
      expect(ops).toContain("Customer reported");
      expect(ops).toContain("Mark reviewed");
    } finally {
      await app.close();
    }
  });

  it("serves syntactically valid customer and ops UI scripts for evidence reporting", () => {
    for (const html of [
      customerChatPage("11111111-1111-4111-8111-111111111111"),
      opsConsolePage()
    ]) {
      const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
      expect(scripts.length).toBeGreaterThan(0);
      for (const script of scripts) expect(() => new Script(script[1] ?? "")).not.toThrow();
    }
  });
});
