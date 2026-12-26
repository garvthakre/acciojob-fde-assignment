import { describe, expect, it } from "vitest";
import twilio from "twilio";
import type { MessageListInstanceCreateOptions } from "twilio/lib/rest/api/v2010/account/message.js";
import {
  TwilioDeliveryError,
  TwilioMessagingAdapter,
  validateTwilioWebhook
} from "../src/channels/twilio-messaging.js";

function createAdapter(create: (options: MessageListInstanceCreateOptions) => Promise<{ sid: string; status: string }>) {
  const requests: MessageListInstanceCreateOptions[] = [];
  const adapter = new TwilioMessagingAdapter({
    messages: {
      create: async (options) => {
        requests.push(options);
        return create(options);
      }
    }
  }, "MG123");
  return { adapter, requests };
}

const consent = {
  status: "OPTED_IN" as const,
  recordedAt: new Date("2020-12-25T10:00:00.000Z"),
  source: "checkout_opt_in",
  revokedAt: null
};

describe("Twilio messaging adapter", () => {
  it("sends a WhatsApp template using E.164 addressing and records the provider status", async () => {
    const { adapter, requests } = createAdapter(async () => ({ sid: "SM123", status: "accepted" }));

    const result = await adapter.send({
      channel: "WHATSAPP",
      recipientE164: "+919876543210",
      consent,
      statusCallbackUrl: "https://example.test/twilio/status",
      kind: "template",
      contentSid: "HX123",
      contentVariables: { "1": "Wakefit", "2": "Kurta" }
    });

    expect(result).toEqual({ providerMessageId: "SM123", status: "accepted" });
    expect(requests[0]).toMatchObject({
      to: "whatsapp:+919876543210",
      messagingServiceSid: "MG123",
      statusCallback: "https://example.test/twilio/status",
      contentSid: "HX123",
      contentVariables: JSON.stringify({ "1": "Wakefit", "2": "Kurta" })
    });
  });

  it("requires a template outside the WhatsApp service window", async () => {
    const { adapter, requests } = createAdapter(async () => ({ sid: "SM123", status: "accepted" }));

    await expect(adapter.send({
      channel: "WHATSAPP",
      recipientE164: "+919876543210",
      consent,
      statusCallbackUrl: "https://example.test/twilio/status",
      kind: "text",
      text: "Hello"
    })).rejects.toThrow(/active customer-service window/i);
    expect(requests).toHaveLength(0);
  });

  it("requires recorded consent and rejects invalid recipient numbers", async () => {
    const { adapter, requests } = createAdapter(async () => ({ sid: "SM123", status: "accepted" }));

    await expect(adapter.send({
      channel: "SMS",
      recipientE164: "9876543210",
      consent,
      statusCallbackUrl: "https://example.test/twilio/status",
      kind: "template",
      contentSid: "HX123",
      contentVariables: {}
    })).rejects.toThrow(/E.164/i);
    expect(requests).toHaveLength(0);
  });

  it("does not expose Twilio provider error details or recipient data", async () => {
    const { adapter } = createAdapter(async () => {
      throw Object.assign(new Error("failed for +919876543210"), { code: 30007 });
    });

    await expect(adapter.send({
      channel: "SMS",
      recipientE164: "+919876543210",
      consent,
      statusCallbackUrl: "https://example.test/twilio/status",
      kind: "template",
      contentSid: "HX123",
      contentVariables: {}
    })).rejects.toMatchObject({ name: "TwilioDeliveryError", providerCode: "30007", message: "Twilio message delivery request failed" });
  });

  it("validates Twilio's signed webhook requests and rejects missing signatures", () => {
    const url = "https://mycompany.com/myapp";
    const params = {
      AccountSid: "ACXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX",
      From: "+12349013030",
      To: "+18005551212",
      Digits: "1234"
    };
    const signature = twilio.getExpectedTwilioSignature("12345", url, params);

    expect(validateTwilioWebhook("12345", signature, url, params)).toBe(true);
    expect(validateTwilioWebhook("12345", undefined, url, params)).toBe(false);
    expect(validateTwilioWebhook("wrong", signature, url, params)).toBe(false);
  });
});
