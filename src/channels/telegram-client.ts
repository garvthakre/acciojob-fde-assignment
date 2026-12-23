export interface TelegramSender {
  sendMessage(chatId: string, text: string): Promise<void>;
}

const maxTelegramMessageLength = 4_096;

/** Thin Bot API client. Always strips the bot token from thrown error messages. */
export class TelegramClient implements TelegramSender {
  constructor(
    private readonly botToken: string,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly timeoutMs = 6_000
  ) {}

  async sendMessage(chatId: string, text: string): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed) return;
    await this.call("sendMessage", {
      chat_id: chatId,
      text: trimmed.slice(0, maxTelegramMessageLength)
    });
  }

  async setWebhook(url: string, secretToken: string): Promise<void> {
    await this.call("setWebhook", {
      url,
      secret_token: secretToken,
      allowed_updates: ["message"]
    });
  }

  private async call(method: "sendMessage" | "setWebhook", body: Record<string, unknown>): Promise<void> {
    const endpoint = `https://api.telegram.org/bot${this.botToken}/${method}`;
    try {
      const response = await this.fetchFn(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs)
      });
      if (!response.ok) {
        const raw = await response.text().catch(() => "");
        throw new Error(`Telegram ${method} failed (${response.status}): ${raw.slice(0, 160)}`);
      }
    } catch (error) {
      const raw = error instanceof Error ? error.message : "unknown Telegram error";
      throw new Error(raw.replaceAll(this.botToken, "[REDACTED]").slice(0, 240));
    }
  }
}
