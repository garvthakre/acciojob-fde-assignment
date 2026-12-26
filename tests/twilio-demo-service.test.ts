import { describe, expect, it } from "vitest";
import { InMemoryTwilioDemoLinkRepository } from "../src/channels/twilio-demo-link-repository.js";
import { TwilioDemoService } from "../src/channels/twilio-demo-service.js";

function createService() {
  const links = new InMemoryTwilioDemoLinkRepository();
  const started: Array<{ awb: string; apiKey: string }> = [];
  const received: Array<{ conversationId: string; text: string }> = [];
  const service = new TwilioDemoService(links, {
    start: async (awb, apiKey) => {
      started.push({ awb, apiKey });
      return {
        conversation: { id: "conversation-1", awb },
        messages: [{ text: "Hello from Dellivery." }]
      };
    },
    receive: async (conversationId, text) => {
      received.push({ conversationId, text });
      return [{ text: `Reply: ${text}` }];
    },
    getStatus: async (conversationId) =>
      conversationId === "conversation-1" ? { awb: "DLV_DEMO_1", state: "OPEN" } : null
  }, {
    tmsBaseUrl: "https://sandbox.example.test",
    authToken: "twilio-auth-token-secret",
    testRecipient: "+919876543210",
    expectedFrom: "whatsapp:+14155238886",
    fetchFn: async (input) => {
      const url = String(input);
      if (url.includes("/v1/sandbox/tenants")) {
        return new Response(JSON.stringify({ api_key: "sandbox-tenant-key" }), { status: 201 });
      }
      if (url.includes("/v1/ndr")) {
        return new Response(JSON.stringify({ data: [{ awb: "DLV_DEMO_1" }] }), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }
  });
  return { service, links, started, received };
}

describe("Twilio sandbox demo service", () => {
  it("starts a sandbox conversation only from the configured WhatsApp test recipient", async () => {
    const { service, started } = createService();
    const messages = await service.handleInbound({
      from: "whatsapp:+919876543210",
      to: "whatsapp:+14155238886",
      body: "/demo"
    });

    expect(started).toEqual([{ awb: "DLV_DEMO_1", apiKey: "sandbox-tenant-key" }]);
    expect(messages.join("\n")).toContain("Hello from Dellivery.");
    expect(messages.join("\n")).toContain("DLV_DEMO_1");
  });

  it("routes follow-up text into the shared conversation and supports status and reset", async () => {
    const { service, received, links } = createService();
    const from = "whatsapp:+919876543210";
    const to = "whatsapp:+14155238886";

    await service.handleInbound({ from, to, body: "/demo" });
    expect(await service.handleInbound({ from, to, body: "hii kya hua" })).toEqual(["Reply: hii kya hua"]);
    expect(received).toEqual([{ conversationId: "conversation-1", text: "hii kya hua" }]);
    expect(await service.handleInbound({ from, to, body: "/status" })).toEqual(["Demo AWB: DLV_DEMO_1\nStatus: OPEN"]);
    expect(await service.handleInbound({ from, to, body: "/reset" })).toEqual([
      "Your demo chat was unlinked. Send /demo to start another sandbox conversation."
    ]);
    expect(await links.getByConversationId("conversation-1")).toBeNull();
  });

  it("does not respond to other recipients, other senders, or channel mismatches", async () => {
    const { service, started } = createService();

    expect(await service.handleInbound({
      from: "whatsapp:+919999999999",
      to: "whatsapp:+14155238886",
      body: "/demo"
    })).toEqual([]);
    expect(await service.handleInbound({
      from: "+919876543210",
      to: "whatsapp:+14155238886",
      body: "/demo"
    })).toEqual([]);
    expect(await service.handleInbound({
      from: "whatsapp:+919876543210",
      to: "whatsapp:+14155220000",
      body: "/demo"
    })).toEqual([]);
    expect(started).toHaveLength(0);
  });
});
