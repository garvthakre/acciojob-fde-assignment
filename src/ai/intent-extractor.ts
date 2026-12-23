import OpenAI from "openai";
import { z } from "zod";
import type { Environment } from "../config/env.js";
import { containsForbiddenPromise } from "../conversations/safety.js";
import type { ConversationLanguage, NdrReason } from "../conversations/types.js";

const intentSchema = z.object({
  intent: z.enum(["explain_issue", "ask_options", "reattempt", "address_update", "prepaid", "rto", "human_handoff", "clarification", "unknown"]),
  language: z.enum(["en", "hinglish", "hi", "ta"]),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  slot: z.enum(["morning", "afternoon", "evening"]).nullable(),
  confidence: z.number().min(0).max(1)
});

const responseSchema = z.object({ text: z.string().trim().min(1).max(900) });

export type ChatHistoryTurn = {
  role: "customer" | "agent";
  text: string;
};

export type ExtractedIntent = z.infer<typeof intentSchema>;
export type IntentExtractionInput = {
  text: string;
  reason: NdrReason;
  language: ConversationLanguage;
  todayIst: string;
  state?: string;
  knownDate?: string | null;
  knownSlot?: string | null;
  recentMessages?: ChatHistoryTurn[];
};

export type ReplyCompositionInput = {
  language: ConversationLanguage;
  goal: string;
  facts: string[];
  allowedOptions: string[];
  state?: string;
  knownDate?: string | null;
  knownSlot?: string | null;
  customerMessage?: string;
  recentMessages?: ChatHistoryTurn[];
};

export interface IntentExtractor {
  extract(input: IntentExtractionInput): Promise<ExtractedIntent | null>;
  compose?(input: ReplyCompositionInput): Promise<string | null>;
}

/**
 * Nexus-inspired provider boundary: strict JSON plus schema validation. The
 * response is advisory only; policy and TMS effects remain in application code.
 */
export class GroqIntentExtractor implements IntentExtractor {
  private readonly client: OpenAI;

  constructor(private readonly apiKey: string, private readonly model: string, timeoutMs = 6_000) {
    this.client = new OpenAI({ apiKey, baseURL: "https://api.groq.com/openai/v1", timeout: timeoutMs, maxRetries: 1 });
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
            content: "You extract a delivery-chat message into JSON only. Never make promises or invent facts. Intents: explain_issue (asks what happened/explanation/language switch to explain), ask_options, reattempt, address_update, prepaid, rto, human_handoff, clarification, unknown. Use state, known_date, known_slot, and recent_messages to interpret short follow-up replies (e.g. 'anytime' while known_date is set is intent='reattempt', date=known_date, slot=null). Language rules: use 'hinglish' for Roman Hindi/Hinglish (e.g. 'kya hua mujhe hindi m smjhaye'), 'hi' for Devanagari script, 'ta' for Tamil script, and 'en' for English. Resolve relative dates using today_ist (Asia/Kolkata). Return exactly: intent, language, date (YYYY-MM-DD or null), slot (morning/afternoon/evening or null), confidence (0..1)."
          },
          {
            role: "user",
            content: JSON.stringify({
              ndr_reason: input.reason,
              default_language: input.language,
              today_ist: input.todayIst,
              state: input.state ?? null,
              known_date: input.knownDate ?? null,
              known_slot: input.knownSlot ?? null,
              recent_messages: sanitizeHistory(input.recentMessages),
              customer_message: redacted
            })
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

  async compose(input: ReplyCompositionInput): Promise<string | null> {
    try {
      const payload = {
        language: input.language,
        goal: input.goal,
        facts: input.facts.map((fact) => redactForLlm(fact) ?? "[ADDRESS REDACTED]"),
        allowed_options: input.allowedOptions,
        state: input.state ?? null,
        known_date: input.knownDate ?? null,
        known_slot: input.knownSlot ?? null,
        customer_message: input.customerMessage ? (redactForLlm(input.customerMessage) ?? "[ADDRESS REDACTED]") : null,
        recent_messages: sanitizeHistory(input.recentMessages)
      };
      const response = await this.client.chat.completions.create({
        model: this.model, temperature: 0.25, response_format: { type: "json_object" },
        messages: [
          { role: "system", content: "You write a short, natural, empathetic delivery-support reply. Return JSON only: {text}. Reply strictly in the requested language ('en', 'hinglish' in Roman script, 'hi' in Devanagari, 'ta' in Tamil). Use only supplied facts and allowed_options. Keep continuity with state, known_date, known_slot, and recent_messages; do not repeat an apology already made in recent_messages. Never mention or promise refunds, discounts, free delivery, cashback, compensation, or details not supplied. Never claim a delivery has been rescheduled unless the goal says so." },
          { role: "user", content: JSON.stringify(payload) }
        ]
      });
      const raw = response.choices[0]?.message.content;
      if (!raw) return null;
      const parsed = responseSchema.safeParse(JSON.parse(raw));
      if (!parsed.success || containsForbiddenPromise(parsed.data.text)) return null;
      return parsed.data.text;
    } catch (error) {
      const detail = error instanceof Error ? error.message.replaceAll(this.apiKey, "[REDACTED]").slice(0, 240) : "unknown provider error";
      console.warn(`[IntentExtractor] Groq response composition unavailable: ${detail}`);
      return null;
    }
  }
}

export class DisabledIntentExtractor implements IntentExtractor {
  async extract(): Promise<ExtractedIntent | null> {
    return null;
  }
  async compose(): Promise<string | null> { return null; }
}

export function createIntentExtractor(environment: Environment): IntentExtractor {
  if (environment.LLM_PROVIDER === "groq" && environment.GROQ_API_KEY) {
    return new GroqIntentExtractor(environment.GROQ_API_KEY, environment.GROQ_MODEL);
  }
  return new DisabledIntentExtractor();
}

export function sanitizeHistory(turns: ChatHistoryTurn[] | undefined): ChatHistoryTurn[] {
  if (!turns || turns.length === 0) return [];
  return turns.slice(-4).map((turn) => ({
    role: turn.role,
    text: redactForLlm(turn.text) ?? "[ADDRESS REDACTED]"
  }));
}

const addressLlmFilter = /(?:address|flat|house|plot|street|landmark|pincode|pin\s*code|near|sector|nagar|colony|apartments?|building|road|lane|cross|gali|mohalla|floor|phase|block|society|enclave|vihar|puram|marg|chowk|bazaar|के पास|पिनकोड|पता|முகவரி|பின்கோடு|அருகில்)/iu;
const indianPhonePattern = /(?:\+91[\s-]?|91[\s-]|0)?[6-9]\d{4}[\s-]?\d{5}\b/g;

/** Do not transmit stored addresses or customer-provided address content to the LLM. */
export function redactForLlm(text: string): string | null {
  if (addressLlmFilter.test(text)) return null;
  return text
    .replace(indianPhonePattern, "[PHONE]")
    .replace(/\b\d{10}\b/g, "[PHONE]")
    .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[EMAIL]")
    .replace(/\b\d{6}\b/g, "[PINCODE]")
    .slice(0, 1_000);
}
