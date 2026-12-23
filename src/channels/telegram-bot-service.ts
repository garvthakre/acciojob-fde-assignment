import { z } from "zod";
import type { TelegramSender } from "./telegram-client.js";
import type { TelegramLinkRepository } from "./telegram-link-repository.js";

export const telegramUpdateSchema = z.object({
  update_id: z.number().optional(),
  message: z.object({
    message_id: z.number().optional(),
    chat: z.object({
      id: z.union([z.number().int(), z.string().min(1)]),
      type: z.string()
    }),
    text: z.string().max(4_000).optional()
  }).optional()
});

export type TelegramUpdate = z.infer<typeof telegramUpdateSchema>;

export type TelegramConversationBridge = {
  start(awb: string, tmsApiKey: string): Promise<{
    conversation: { id: string; awb: string; state: string };
    messages: Array<{ text: string }>;
  }>;
  receive(conversationId: string, text: string): Promise<Array<{ text: string }>>;
  getStatus?(conversationId: string): Promise<{ awb: string; state: string } | null>;
};

export type TelegramBotOptions = {
  tmsBaseUrl: string;
  syncApiKey?: string;
  enableDemo?: boolean;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
};

const awbPattern = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Thin Telegram channel adapter. All policy, STOP handling, PII redaction,
 * Groq extraction, confirmation, and TMS writes stay inside EvaluationService.
 */
export class TelegramBotService {
  private readonly fetchFn: typeof fetch;
  private readonly timeoutMs: number;

  constructor(
    private readonly links: TelegramLinkRepository,
    private readonly conversations: TelegramConversationBridge,
    private readonly sender: TelegramSender,
    private readonly options: TelegramBotOptions
  ) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 6_000;
  }

  async handleUpdate(update: TelegramUpdate): Promise<void> {
    const message = update.message;
    if (!message || message.chat.type !== "private") return;
    const text = message.text?.trim();
    if (!text) return;

    const chatId = String(message.chat.id);
    if (text.startsWith("/")) {
      const [rawCommand = "", arg = ""] = text.split(/\s+/, 2);
      const command = rawCommand.split("@")[0]?.toLowerCase() ?? "";
      await this.handleCommand(chatId, command, arg.trim());
      return;
    }

    const link = await this.links.getByChatId(chatId);
    if (!link) {
      await this.sender.sendMessage(chatId, this.unlinkedHelpMessage());
      return;
    }

    const replies = await this.conversations.receive(link.conversationId, text);
    for (const reply of replies) {
      await this.sender.sendMessage(chatId, reply.text);
    }
  }

  async relayAgentReply(conversationId: string, text: string): Promise<boolean> {
    const link = await this.links.getByConversationId(conversationId);
    if (!link) return false;
    await this.sender.sendMessage(link.chatId, text);
    return true;
  }

  private async handleCommand(chatId: string, command: string, arg: string): Promise<void> {
    if (command === "/help") {
      await this.sender.sendMessage(chatId, this.helpMessage());
      return;
    }

    if (command === "/reset" || command === "/unlink") {
      await this.links.deleteByChatId(chatId);
      await this.sender.sendMessage(
        chatId,
        "This chat has been unlinked. Any previous opt-out remains active. " + this.unlinkedHelpMessage()
      );
      return;
    }

    if (command === "/status") {
      const link = await this.links.getByChatId(chatId);
      if (!link) {
        await this.sender.sendMessage(chatId, this.unlinkedHelpMessage());
        return;
      }
      const status = this.conversations.getStatus ? await this.conversations.getStatus(link.conversationId) : null;
      await this.sender.sendMessage(
        chatId,
        status
          ? `Linked AWB: ${status.awb}\nStatus: ${status.state}`
          : `Linked AWB: ${link.awb}`
      );
      return;
    }

    if (command === "/demo" || (command === "/start" && arg.toLowerCase() === "demo")) {
      await this.startDemo(chatId);
      return;
    }

    if (command === "/start") {
      if (!arg) {
        await this.sender.sendMessage(chatId, this.helpMessage());
        return;
      }
      if (!awbPattern.test(arg)) {
        await this.sender.sendMessage(chatId, "Please send a valid AWB, for example: /start DLV12345");
        return;
      }
      if (!this.options.syncApiKey) {
        await this.sender.sendMessage(chatId, "AWB lookup is not configured on this server (TMS_SYNC_API_KEY missing).");
        return;
      }
      try {
        const started = await this.conversations.start(arg, this.options.syncApiKey);
        await this.links.upsert({ chatId, conversationId: started.conversation.id, awb: started.conversation.awb });
        for (const msg of started.messages) await this.sender.sendMessage(chatId, msg.text);
      } catch {
        await this.sender.sendMessage(chatId, `Could not find an active NDR for AWB ${arg}. Please check the number and try again.`);
      }
      return;
    }

    await this.sender.sendMessage(chatId, this.helpMessage());
  }

  private async startDemo(chatId: string): Promise<void> {
    if (!this.options.enableDemo) {
      await this.sender.sendMessage(chatId, "Demo mode is disabled on this deployment. Send /start <AWB> to open an active shipment.");
      return;
    }
    try {
      const { awb, apiKey } = await this.createSandboxNdr();
      const started = await this.conversations.start(awb, apiKey);
      await this.links.upsert({ chatId, conversationId: started.conversation.id, awb: started.conversation.awb });
      for (const msg of started.messages) await this.sender.sendMessage(chatId, msg.text);
      await this.sender.sendMessage(
        chatId,
        `Demo AWB: ${awb}\nReply in English, Hinglish, Hindi, or Tamil. Send STOP to opt out, /status to check state, or /reset to start over.`
      );
    } catch {
      await this.sender.sendMessage(chatId, "Could not start a demo delivery right now. Please try /demo again in a moment.");
    }
  }

  private async createSandboxNdr(): Promise<{ awb: string; apiKey: string }> {
    const tenantResponse = await this.fetchFn(new URL("/v1/sandbox/tenants", this.options.tmsBaseUrl), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
      signal: AbortSignal.timeout(this.timeoutMs)
    });
    if (!tenantResponse.ok) throw new Error(`Sandbox tenant creation failed (${tenantResponse.status})`);
    const tenant = (await tenantResponse.json()) as { api_key?: unknown };
    if (typeof tenant.api_key !== "string" || tenant.api_key.length === 0) {
      throw new Error("Sandbox tenant response missing api_key");
    }

    const ndrResponse = await this.fetchFn(new URL("/v1/ndr?status=open&page=1&per_page=1", this.options.tmsBaseUrl), {
      headers: { Authorization: `Bearer ${tenant.api_key}`, Accept: "application/json" },
      signal: AbortSignal.timeout(this.timeoutMs)
    });
    if (!ndrResponse.ok) throw new Error(`Sandbox NDR fetch failed (${ndrResponse.status})`);
    const ndrPayload = (await ndrResponse.json()) as { data?: Array<{ awb?: unknown }>; ndr?: Array<{ awb?: unknown }>; events?: Array<{ awb?: unknown }> };
    const firstEvent = (ndrPayload.data ?? ndrPayload.ndr ?? ndrPayload.events ?? [])[0];
    if (!firstEvent || typeof firstEvent.awb !== "string" || firstEvent.awb.length === 0) {
      throw new Error("No open sandbox NDR available");
    }
    return { awb: firstEvent.awb, apiKey: tenant.api_key };
  }

  private unlinkedHelpMessage(): string {
    return this.options.enableDemo
      ? "Send /demo to try a live sandbox failed delivery, or /start <AWB> to open your shipment."
      : "Send /start <AWB> to open your shipment delivery chat.";
  }

  private helpMessage(): string {
    const lines = [
      "Welcome to Dellivery NDR Rescue.",
      this.options.enableDemo ? "• /demo — start a live sandbox NDR conversation" : null,
      "• /start <AWB> — start a delivery recovery chat",
      "• /status — show linked AWB and status",
      "• /reset — unlink this chat",
      "Reply naturally in English, Hinglish, Hindi, or Tamil. Send STOP anytime to opt out."
    ].filter(Boolean);
    return lines.join("\n");
  }
}
