import { createHmac } from "node:crypto";
import type { TwilioDemoLinkRepository } from "./twilio-demo-link-repository.js";
import { createSandboxNdr } from "../tms/sandbox-demo.js";

export type TwilioDemoConversationBridge = {
  start(awb: string, tmsApiKey: string): Promise<{
    conversation: { id: string; awb: string };
    messages: Array<{ text: string }>;
  }>;
  receive(conversationId: string, text: string): Promise<Array<{ text: string }>>;
  getStatus?(conversationId: string): Promise<{ awb: string; state: string } | null>;
};

export type TwilioDemoOptions = {
  tmsBaseUrl: string;
  authToken: string;
  testRecipient: string;
  expectedFrom: string;
  fetchFn?: typeof fetch;
};

export class TwilioDemoService {
  private readonly fetchFn: typeof fetch;
  private readonly recipientKey: string;

  constructor(
    private readonly links: TwilioDemoLinkRepository,
    private readonly conversations: TwilioDemoConversationBridge,
    private readonly options: TwilioDemoOptions
  ) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.recipientKey = createHmac("sha256", options.authToken)
      .update(`${options.expectedFrom}:${normalizeTwilioAddress(options.testRecipient)}`)
      .digest("hex");
  }

  async handleInbound(input: { from: string; to: string; body: string }): Promise<string[]> {
    const expectsWhatsApp = this.options.expectedFrom.toLowerCase().startsWith("whatsapp:");
    const isWhatsAppInbound = input.from.toLowerCase().startsWith("whatsapp:");
    if (
      expectsWhatsApp !== isWhatsAppInbound ||
      normalizeTwilioAddress(input.from) !== normalizeTwilioAddress(this.options.testRecipient) ||
      input.to.trim().toLowerCase() !== this.options.expectedFrom.trim().toLowerCase()
    ) {
      return [];
    }

    const text = input.body.trim();
    const command = text.toLowerCase();
    if (command === "/demo" || command === "demo") {
      return this.startDemo();
    }
    if (command === "/help" || command === "help") {
      return ["Send /demo to start a sandbox delivery conversation, /status to view it, or /reset to unlink it."];
    }
    if (command === "/reset" || command === "reset") {
      await this.links.deleteByRecipientKey(this.recipientKey);
      return ["Your demo chat was unlinked. Send /demo to start another sandbox conversation."];
    }

    const link = await this.links.getByRecipientKey(this.recipientKey);
    if (!link) return ["Welcome to the Dellivery demo. Send /demo to start a sandbox delivery conversation."];
    if (command === "/status" || command === "status") {
      const status = this.conversations.getStatus ? await this.conversations.getStatus(link.conversationId) : null;
      return [status ? `Demo AWB: ${status.awb}\nStatus: ${status.state}` : `Demo AWB: ${link.awb}`];
    }
    if (!text) return [];
    const replies = await this.conversations.receive(link.conversationId, text);
    return replies.map((reply) => reply.text);
  }

  private async startDemo(): Promise<string[]> {
    const { awb, apiKey } = await createSandboxNdr(this.options.tmsBaseUrl, this.fetchFn);
    const started = await this.conversations.start(awb, apiKey);
    await this.links.upsert({
      recipientKey: this.recipientKey,
      conversationId: started.conversation.id,
      awb: started.conversation.awb
    });
    return [
      ...started.messages.map((message) => message.text),
      `Demo AWB: ${started.conversation.awb}\nThis is a sandbox conversation. Send /status or /reset anytime.`
    ];
  }
}

export function normalizeTwilioAddress(value: string): string {
  const address = value.trim();
  return address.startsWith("whatsapp:") ? address.slice("whatsapp:".length) : address;
}
