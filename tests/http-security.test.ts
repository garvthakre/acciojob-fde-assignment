import { describe, expect, it } from "vitest";
import twilio from "twilio";
import { createApp } from "../src/app.js";
import { loadEnvironment } from "../src/config/env.js";
import { InMemoryIpRateLimiter, timingSafeEqualString, verifyOpsAuth, verifyWebhookSecret } from "../src/security/http-security.js";

const validKey = Buffer.alloc(32, 7).toString("base64");
const zeroKey = Buffer.alloc(32, 0).toString("base64");

describe("HTTP security helpers", () => {
  it("compares secrets safely without accepting missing or mismatched values", () => {
    expect(timingSafeEqualString("super-secret-value", "super-secret-value")).toBe(true);
    expect(timingSafeEqualString("super-secret-valuX", "super-secret-value")).toBe(false);
    expect(timingSafeEqualString(undefined, "super-secret-value")).toBe(false);
    expect(verifyWebhookSecret("webhook-secret-1234", "webhook-secret-1234")).toBe(true);
    expect(verifyWebhookSecret("short", "webhook-secret-1234")).toBe(false);
  });

  it("supports Bearer and HTTP Basic authentication for ops routes", () => {
    const token = "ops-strong-token-12345";
    const basicHeader = `Basic ${Buffer.from(`ops:${token}`).toString("base64")}`;
    const wrongBasicHeader = `Basic ${Buffer.from("ops:wrong-password").toString("base64")}`;

    expect(verifyOpsAuth(`Bearer ${token}`, token)).toBe(true);
    expect(verifyOpsAuth(basicHeader, token)).toBe(true);
    expect(verifyOpsAuth(wrongBasicHeader, token)).toBe(false);
    expect(verifyOpsAuth(undefined, token)).toBe(false);
    expect(verifyOpsAuth("Digest foo", token)).toBe(false);
  });

  it("rate-limits repeated requests per IP and resets after the window", () => {
    let now = 0;
    const limiter = new InMemoryIpRateLimiter(2, 10_000, () => now);

    expect(limiter.allow("1.2.3.4").allowed).toBe(true);
    expect(limiter.allow("1.2.3.4").allowed).toBe(true);
    const blocked = limiter.allow("1.2.3.4");
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(10);
    expect(limiter.allow("5.6.7.8").allowed).toBe(true);

    now = 10_001;
    expect(limiter.allow("1.2.3.4").allowed).toBe(true);
  });

  it("rejects malformed or placeholder encryption keys in production", () => {
    const base = {
      DATABASE_URL: "postgres://postgres:postgres@localhost:5432/test",
      TMS_BASE_URL: "https://sandbox.example.test",
      NODE_ENV: "production"
    };

    expect(() => loadEnvironment({ ...base, ACTION_ENCRYPTION_KEY: zeroKey })).toThrow(/placeholder/i);
    expect(() => loadEnvironment({ ...base, ACTION_ENCRYPTION_KEY: Buffer.alloc(16, 1).toString("base64") })).toThrow(/32 bytes/i);
    expect(loadEnvironment({ ...base, ACTION_ENCRYPTION_KEY: validKey }).ACTION_ENCRYPTION_KEY).toBe(validKey);
  });

  it("treats blank optional environment variables as unset", () => {
    const parsed = loadEnvironment({
      DATABASE_URL: "postgres://postgres:postgres@localhost:5432/test",
      TMS_BASE_URL: "https://sandbox.example.test",
      ACTION_ENCRYPTION_KEY: validKey,
      NODE_ENV: "production",
      PUBLIC_BASE_URL: "   ",
      TMS_SYNC_API_KEY: "",
      TMS_WEBHOOK_SECRET: "",
      OPS_AUTH_TOKEN: "",
      TELEGRAM_BOT_TOKEN: "",
      TELEGRAM_WEBHOOK_SECRET: "",
      TELEGRAM_ENABLE_DEMO: ""
    });
    expect(parsed.PUBLIC_BASE_URL).toBeUndefined();
    expect(parsed.TMS_SYNC_API_KEY).toBeUndefined();
    expect(parsed.TMS_WEBHOOK_SECRET).toBeUndefined();
    expect(parsed.OPS_AUTH_TOKEN).toBeUndefined();
    expect(parsed.TELEGRAM_BOT_TOKEN).toBeUndefined();
    expect(parsed.TELEGRAM_ENABLE_DEMO).toBe(false);
    expect(parsed.TWILIO_DEMO_ENABLED).toBe(false);
  });

  it("requires a strictly scoped Twilio test recipient and public webhook URL", () => {
    const base = {
      DATABASE_URL: "postgres://postgres:postgres@localhost:5432/test",
      TMS_BASE_URL: "https://sandbox.example.test",
      ACTION_ENCRYPTION_KEY: validKey,
      TWILIO_DEMO_ENABLED: "true"
    };

    expect(() => loadEnvironment(base)).toThrow(/TWILIO_AUTH_TOKEN/);
    expect(() => loadEnvironment({
      ...base,
      TWILIO_AUTH_TOKEN: "test-auth-token",
      TWILIO_TEST_RECIPIENT: "919876543210",
      TWILIO_SENDER_ADDRESS: "whatsapp:+14155238886",
      PUBLIC_BASE_URL: "https://example.test"
    })).toThrow(/TWILIO_TEST_RECIPIENT/);
    expect(loadEnvironment({
      ...base,
      TWILIO_AUTH_TOKEN: "test-auth-token",
      TWILIO_TEST_RECIPIENT: "+919876543210",
      TWILIO_SENDER_ADDRESS: "whatsapp:+14155238886",
      PUBLIC_BASE_URL: "https://example.test",
      NODE_ENV: "production"
    }).TWILIO_DEMO_ENABLED).toBe(true);
  });

  it("enforces security headers, ops auth, and webhook auth in production mode", async () => {
    const app = createApp({
      nodeEnv: "production",
      databaseUrl: "postgres://postgres:postgres@127.0.0.1:5432/unused",
      tmsBaseUrl: "https://sandbox.example.test",
      encryptionKey: validKey
    });
    try {
      const health = await app.inject({ method: "GET", url: "/health" });
      expect(health.statusCode).toBe(200);
      expect(health.headers["x-content-type-options"]).toBe("nosniff");
      expect(health.headers["x-frame-options"]).toBe("DENY");
      expect(health.headers["referrer-policy"]).toBe("no-referrer");
      expect(health.headers["content-security-policy"]).toContain("frame-ancestors 'none'");

      const opsUnconfigured = await app.inject({ method: "GET", url: "/api/ops/metrics" });
      expect(opsUnconfigured.statusCode).toBe(503);

      const webhookUnconfigured = await app.inject({
        method: "POST",
        url: "/api/tms/webhooks/ndr-created",
        payload: {}
      });
      expect(webhookUnconfigured.statusCode).toBe(503);
    } finally {
      await app.close();
    }
  });

  it("rejects unauthorized ops and webhook requests when secrets are configured", async () => {
    const app = createApp({
      nodeEnv: "production",
      databaseUrl: "postgres://postgres:postgres@127.0.0.1:5432/unused",
      tmsBaseUrl: "https://sandbox.example.test",
      encryptionKey: validKey,
      opsAuthToken: "ops-token-123456789",
      webhookSecret: "webhook-secret-123456"
    });
    try {
      const opsDenied = await app.inject({ method: "GET", url: "/ops" });
      expect(opsDenied.statusCode).toBe(401);
      expect(opsDenied.headers["www-authenticate"]).toContain("Basic");

      const opsAllowed = await app.inject({
        method: "GET",
        url: "/ops",
        headers: { authorization: "Bearer ops-token-123456789" }
      });
      expect(opsAllowed.statusCode).toBe(200);

      const webhookDenied = await app.inject({
        method: "POST",
        url: "/api/tms/webhooks/ndr-created",
        headers: { "x-tms-webhook-secret": "wrong" },
        payload: {}
      });
      expect(webhookDenied.statusCode).toBe(401);

      const inboxStartUnconfigured = await app.inject({
        method: "POST",
        url: "/api/ops/inbox/DLV123/start",
        headers: { authorization: "Bearer ops-token-123456789" }
      });
      expect(inboxStartUnconfigured.statusCode).toBe(503);

      const opsReplyDenied = await app.inject({
        method: "POST",
        url: "/api/ops/cases/11111111-1111-4111-8111-111111111111/messages",
        payload: { text: "Hello" }
      });
      expect(opsReplyDenied.statusCode).toBe(401);

      const readyDown = await app.inject({ method: "GET", url: "/ready" });
      expect(readyDown.statusCode).toBe(503);
    } finally {
      await app.close();
    }
  });

  it("rejects unsigned Twilio requests and disables the webhook by default", async () => {
    const unconfigured = createApp({
      nodeEnv: "production",
      databaseUrl: "postgres://postgres:postgres@127.0.0.1:5432/unused",
      tmsBaseUrl: "https://sandbox.example.test",
      encryptionKey: validKey
    });
    try {
      const disabled = await unconfigured.inject({
        method: "POST",
        url: "/api/channels/twilio/webhook",
        payload: "From=%2B919876543210&To=whatsapp%3A%2B14155238886&Body=%2Fdemo",
        headers: { "content-type": "application/x-www-form-urlencoded" }
      });
      expect(disabled.statusCode).toBe(503);
    } finally {
      await unconfigured.close();
    }

    const configured = createApp({
      nodeEnv: "production",
      databaseUrl: "postgres://postgres:postgres@127.0.0.1:5432/unused",
      tmsBaseUrl: "https://sandbox.example.test",
      encryptionKey: validKey,
      publicBaseUrl: "https://example.test",
      twilioDemoEnabled: true,
      twilioAuthToken: "test-auth-token",
      twilioTestRecipient: "+919876543210",
      twilioSenderAddress: "whatsapp:+14155238886"
    });
    try {
      const callbackParams = {
        From: "whatsapp:+919876543210",
        To: "whatsapp:+14155238886",
        Body: "/help",
        MessageSid: "SM123"
      };
      const signature = twilio.getExpectedTwilioSignature(
        "test-auth-token",
        "https://example.test/api/channels/twilio/webhook",
        callbackParams
      );
      const signed = await configured.inject({
        method: "POST",
        url: "/api/channels/twilio/webhook",
        payload: new URLSearchParams(callbackParams).toString(),
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-twilio-signature": signature
        }
      });
      expect(signed.statusCode).toBe(200);
      expect(signed.headers["content-type"]).toContain("text/xml");
      expect(signed.body).toContain("Send /demo");

      const unsigned = await configured.inject({
        method: "POST",
        url: "/api/channels/twilio/webhook",
        payload: "From=whatsapp%3A%2B919876543210&To=whatsapp%3A%2B14155238886&Body=%2Fdemo",
        headers: { "content-type": "application/x-www-form-urlencoded" }
      });
      expect(unsigned.statusCode).toBe(401);
    } finally {
      await configured.close();
    }
  });
});
