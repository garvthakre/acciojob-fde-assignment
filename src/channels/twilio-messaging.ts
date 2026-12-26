import twilio from "twilio";
import type { MessageListInstanceCreateOptions } from "twilio/lib/rest/api/v2010/account/message.js";

export type TwilioChannel = "WHATSAPP" | "SMS";
export type TwilioConsentEvidence = {
  status: "OPTED_IN";
  recordedAt: Date;
  source: string;
  revokedAt: null;
};

export type TwilioMessageClient = {
  messages: {
    create(options: MessageListInstanceCreateOptions): Promise<{ sid: string; status: string }>;
  };
};

export type TwilioMessageInput = {
  channel: TwilioChannel;
  recipientE164: string;
  statusCallbackUrl: string;
  consent: TwilioConsentEvidence;
} & (
  | { kind: "template"; contentSid: string; contentVariables: Record<string, string> }
  | { kind: "text"; text: string; customerServiceWindowEndsAt?: Date }
);

export class TwilioDeliveryError extends Error {
  constructor(readonly providerCode: string | null) {
    super("Twilio message delivery request failed");
    this.name = "TwilioDeliveryError";
  }
}

export class TwilioMessagingAdapter {
  constructor(private readonly client: TwilioMessageClient, private readonly messagingServiceSid: string) {}

  async send(input: TwilioMessageInput): Promise<{ providerMessageId: string; status: string }> {
    if (!this.messagingServiceSid) throw new Error("Twilio Messaging Service is not configured");
    const recipient = normalizeE164(input.recipientE164);
    if (!recipient) throw new Error("Recipient must be a valid E.164 phone number");
    if (
      input.consent.status !== "OPTED_IN" ||
      input.consent.revokedAt !== null ||
      !Number.isFinite(input.consent.recordedAt.getTime()) ||
      input.consent.recordedAt > new Date() ||
      !input.consent.source.trim()
    ) {
      throw new Error("Recorded customer messaging consent is required");
    }

    let options: MessageListInstanceCreateOptions;
    if (input.kind === "template") {
      if (!input.contentSid.trim()) throw new Error("An approved Twilio Content Template SID is required");
      options = {
        to: channelAddress(input.channel, recipient),
        messagingServiceSid: this.messagingServiceSid,
        statusCallback: input.statusCallbackUrl,
        contentSid: input.contentSid,
        contentVariables: JSON.stringify(input.contentVariables)
      };
    } else {
      if (input.channel === "WHATSAPP" && (!input.customerServiceWindowEndsAt || input.customerServiceWindowEndsAt <= new Date())) {
        throw new Error("WhatsApp free-form messages require an active customer-service window");
      }
      options = {
        to: channelAddress(input.channel, recipient),
        messagingServiceSid: this.messagingServiceSid,
        statusCallback: input.statusCallbackUrl,
        body: input.text
      };
    }

    try {
      const message = await this.client.messages.create(options);
      return { providerMessageId: message.sid, status: message.status };
    } catch (error) {
      throw new TwilioDeliveryError(providerErrorCode(error));
    }
  }
}

export function createTwilioMessagingAdapter(input: {
  accountSid: string;
  apiKeySid: string;
  apiKeySecret: string;
  messagingServiceSid: string;
}): TwilioMessagingAdapter {
  const client = twilio(input.apiKeySid, input.apiKeySecret, { accountSid: input.accountSid });
  return new TwilioMessagingAdapter(client, input.messagingServiceSid);
}

export function validateTwilioWebhook(
  authToken: string,
  signature: string | undefined,
  requestUrl: string,
  parameters: Record<string, string | string[]>
): boolean {
  if (!signature) return false;
  return twilio.validateRequest(authToken, signature, requestUrl, parameters);
}

function normalizeE164(value: string): string | null {
  const normalized = value.trim();
  return /^\+[1-9]\d{7,14}$/.test(normalized) ? normalized : null;
}

function channelAddress(channel: TwilioChannel, recipient: string): string {
  return channel === "WHATSAPP" ? `whatsapp:${recipient}` : recipient;
}

function providerErrorCode(error: unknown): string | null {
  if (!error || typeof error !== "object" || !("code" in error)) return null;
  const code = error.code;
  return typeof code === "string" || typeof code === "number" ? String(code).slice(0, 40) : null;
}
