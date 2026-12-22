import OpenAI from "openai";
import { z } from "zod";
import type { Environment } from "../config/env.js";
import type { ConversationLanguage, NdrReason } from "../conversations/types.js";

const intentSchema = z.object({
  intent: z.enum(["reattempt", "prepaid", "rto", "unknown"]),
  language: z.enum(["en", "hinglish", "hi", "ta"]),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  slot: z.enum(["morning", "afternoon", "evening"]).nullable(),
  confidence: z.number().min(0).max(1)
});

export type ExtractedIntent = z.infer<typeof intentSchema>;
export type IntentExtractionInput = {
  text: string;
  reason: NdrReason;
  language: ConversationLanguage;
  todayIst: string;
};

export interface IntentExtractor {
  extract(input: IntentExtractionInput): Promise<ExtractedIntent | null>;
}

/**
 * Nexus-inspired provider boundary: strict JSON plus schema validation. The
 * response is advisory only; policy and TMS effects remain in application code.
 */
export class GroqIntentExtractor implements IntentExtractor {
  private readonly client: OpenAI;

  constructor(private readonly apiKey: string, private readonly model: string) {
    this.client = new OpenAI({ apiKey, baseURL: "https://api.groq.com/openai/v1" });
  }

  async extract(input: IntentExtractionInput): Promise<ExtractedIntent | null> {
    const redacted = redactForLlm(input.text);
    if (!redacted) return null;
    try {
      const response = await this.client.chat.completions.create({
        model: this.model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: "You extract delivery intent into JSON only. Never make promises, never suggest an action, and never invent missing data. Allowed intents are reattempt, prepaid, rto, unknown. Resolve relative dates using today in Asia/Kolkata. Return exactly: intent, language, date (YYYY-MM-DD or null), slot (morning/afternoon/evening or null), confidence (0..1)."
          },
          {
            role: "user",
            content: JSON.stringify({ ndr_reason: input.reason, default_language: input.language, today_ist: input.todayIst, customer_message: redacted })
          }
        ]
      });
      const raw = response.choices[0]?.message.content;
      if (!raw) return null;
      const parsed = intentSchema.safeParse(JSON.parse(raw));
      return parsed.success && parsed.data.confidence >= 0.65 ? parsed.data : null;
    } catch (error) {
      const detail = error instanceof Error ? error.message.replaceAll(this.apiKey, "[REDACTED]").slice(0, 240) : "unknown provider error";
      console.warn(`[IntentExtractor] Groq extraction unavailable: ${detail}`);
      return null;
    }
  }
}

export class DisabledIntentExtractor implements IntentExtractor {
  async extract(): Promise<ExtractedIntent | null> {
    return null;
  }
}

export function createIntentExtractor(environment: Environment): IntentExtractor {
  if (environment.LLM_PROVIDER === "groq" && environment.GROQ_API_KEY) {
    return new GroqIntentExtractor(environment.GROQ_API_KEY, environment.GROQ_MODEL);
  }
  return new DisabledIntentExtractor();
}

/** Do not transmit stored addresses or customer-provided address content to the LLM. */
export function redactForLlm(text: string): string | null {
  if (/(?:address|flat|house|plot|street|landmark|pincode|pin\s*code|near|के पास|पिनकोड|முகவரி|பின்கோடு|அருகில்)/iu.test(text)) return null;
  return text
    .replace(/\b\d{10}\b/g, "[PHONE]")
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[EMAIL]")
    .replace(/\b\d{6}\b/g, "[PINCODE]")
    .slice(0, 1_000);
}
