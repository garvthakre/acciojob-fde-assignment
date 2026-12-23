import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { TelegramBotService } from "../src/channels/telegram-bot-service.js";
import { TelegramClient } from "../src/channels/telegram-client.js";
import { InMemoryTelegramLinkRepository } from "../src/channels/telegram-link-repository.js";
import { InMemoryActionRepository } from "../src/actions/action-repository.js";
import { DeliveryActionService } from "../src/actions/action-service.js";
import { ConversationOrchestrator } from "../src/conversations/orchestrator.js";
import { InMemoryConversationRepository } from "../src/conversations/repository.js";
import { TmsClient } from "../src/tms/tms-client.js";

const validKey = Buffer.alloc(32, 9).toString("base64");

function createTestBot(options: { enableDemo?: boolean; syncApiKey?: string } = {}) {
  const sent: Array<{ chatId: string; text: string }> = [];
  const tmsWrites: string[] = [];
  const now = new Date("2026-12-23T09:00:00.000Z");

  const tmsClient = new TmsClient({
    baseUrl: "https://sandbox.example.test",
    apiKey: "tenant-key",
    fetchFn: async (input, init) => {
      if (init?.method === "POST") tmsWrites.push(String(input));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
  });
  const convRepo = new InMemoryConversationRepository();
  const orchestrator = new ConversationOrchestrator(
    convRepo,
    new DeliveryActionService(new InMemoryActionRepository(), tmsClient, () => now),
    tmsClient,
    undefined,
    () => now
  );
  const links = new InMemoryTelegramLinkRepository();
  const bot = new TelegramBotService(
    links,
    {
      start: async (awb) => orchestrator.start({ awb, brand: "Wakefit", productName: "Pillow", reason: "CUSTOMER_NOT_REACHABLE", encryptedTmsKey: "sealed" }),
      receive: (id, text) => orchestrator.receive(id, text),
      getStatus: async (id) => {
        const conv = await convRepo.get(id);
        return conv ? { awb: conv.awb, state: conv.state } : null;
      }
    },
    { sendMessage: async (chatId, text) => { sent.push({ chatId, text }); } },
    {
      tmsBaseUrl: "https://sandbox.example.test",
      syncApiKey: options.syncApiKey,
      enableDemo: options.enableDemo ?? true,
      fetchFn: async (input) => {
        const url = String(input);
        if (url.includes("/v1/sandbox/tenants")) return new Response(JSON.stringify({ api_key: "temp-key" }), { status: 201 });
        if (url.includes("/v1/ndr")) return new Response(JSON.stringify({ data: [{ awb: "DLV_DEMO_1" }], next_page: null }), { status: 200 });
        throw new Error(`Unexpected URL: ${url}`);
      }
    }
  );
  return { bot, sent, tmsWrites, links };
}

describe("Telegram bot adapter", () => {
  it("starts a live sandbox demo via /demo, handles Hinglish + STOP, and stays silent after opt-out", async () => {
    const { bot, sent, tmsWrites } = createTestBot();

    await bot.handleUpdate({ message: { chat: { id: 101, type: "private" }, text: "/demo" } });
    expect(sent[0]?.text).toMatch(/Wakefit|Pillow/i);
    expect(sent[1]?.text).toContain("DLV_DEMO_1");

    await bot.handleUpdate({ message: { chat: { id: 101, type: "private" }, text: "kal morning" } });
    expect(sent[sent.length - 1]?.text).toMatch(/2026-12-24/);

    await bot.handleUpdate({ message: { chat: { id: 101, type: "private" }, text: "STOP" } });
    expect(sent[sent.length - 1]?.text).toMatch(/opt out|opted out/i);
    expect(tmsWrites.some((url) => url.includes("/opt-out"))).toBe(true);

    const countBeforeSilence = sent.length;
    await bot.handleUpdate({ message: { chat: { id: 101, type: "private" }, text: "hello?" } });
    expect(sent).toHaveLength(countBeforeSilence);
  });

  it("supports /start <AWB>, /status, /reset, and relays human agent replies", async () => {
    const { bot, sent, links } = createTestBot({ enableDemo: false, syncApiKey: "sync-key" });

    await bot.handleUpdate({ message: { chat: { id: 202, type: "private" }, text: "/start DLV999" } });
    const link = await links.getByChatId("202");
    expect(link?.awb).toBe("DLV999");

    await bot.handleUpdate({ message: { chat: { id: 202, type: "private" }, text: "/status" } });
    expect(sent[sent.length - 1]?.text).toContain("DLV999");

    const relayed = await bot.relayAgentReply(link!.conversationId, "Human agent here!");
    expect(relayed).toBe(true);
    expect(sent[sent.length - 1]).toEqual({ chatId: "202", text: "Human agent here!" });

    await bot.handleUpdate({ message: { chat: { id: 202, type: "private" }, text: "/reset" } });
    expect(await links.getByChatId("202")).toBeNull();
  });

  it("ignores non-private chats and refuses /demo when disabled", async () => {
    const { bot, sent } = createTestBot({ enableDemo: false });

    await bot.handleUpdate({ message: { chat: { id: -100, type: "group" }, text: "/demo" } });
    expect(sent).toHaveLength(0);

    await bot.handleUpdate({ message: { chat: { id: 303, type: "private" }, text: "/demo" } });
    expect(sent[0]?.text).toMatch(/disabled/i);
  });

  it("redacts the bot token from Telegram API error messages", async () => {
    const secretToken = "123456:SUPER_SECRET_BOT_TOKEN";
    const client = new TelegramClient(secretToken, async () => {
      throw new Error(`network failure calling https://api.telegram.org/bot${secretToken}/sendMessage`);
    });

    await expect(client.sendMessage("1", "hi")).rejects.toThrow(/\[REDACTED\]/);
    await expect(client.sendMessage("1", "hi")).rejects.not.toThrow(secretToken);
  });

  it("fails closed on Telegram webhook routes when unconfigured or unauthorized", async () => {
    const unconfigured = createApp({
      nodeEnv: "production",
      databaseUrl: "postgres://postgres:postgres@127.0.0.1:5432/unused",
      tmsBaseUrl: "https://sandbox.example.test",
      encryptionKey: validKey
    });
    try {
      const res = await unconfigured.inject({ method: "POST", url: "/api/channels/telegram/webhook", payload: {} });
      expect(res.statusCode).toBe(503);
    } finally {
      await unconfigured.close();
    }

    const secured = createApp({
      nodeEnv: "production",
      databaseUrl: "postgres://postgres:postgres@127.0.0.1:5432/unused",
      tmsBaseUrl: "https://sandbox.example.test",
      encryptionKey: validKey,
      telegramBotToken: "123456:TEST_TOKEN_VALUE",
      telegramWebhookSecret: "telegram-webhook-secret-123"
    });
    try {
      const denied = await secured.inject({
        method: "POST",
        url: "/api/channels/telegram/webhook",
        headers: { "x-telegram-bot-api-secret-token": "wrong" },
        payload: {}
      });
      expect(denied.statusCode).toBe(401);

      const allowed = await secured.inject({
        method: "POST",
        url: "/api/channels/telegram/webhook",
        headers: { "x-telegram-bot-api-secret-token": "telegram-webhook-secret-123" },
        payload: { update_id: 1 }
      });
      expect(allowed.statusCode).toBe(200);
      expect(allowed.json()).toEqual({ ok: true });
    } finally {
      await secured.close();
    }
  });
});
