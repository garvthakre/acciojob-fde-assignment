import { randomUUID } from "node:crypto";
import type { DeliveryActionService } from "../actions/action-service.js";
import type { IntentExtractor } from "../ai/intent-extractor.js";
import { DisabledIntentExtractor } from "../ai/intent-extractor.js";
import { validateReattempt } from "../actions/validation.js";
import { openingMessage, messageFor } from "./copy.js";
import { extractOutcome, extractReattemptDraft, isAffirmative } from "./parse.js";
import type { ConversationRepository } from "./repository.js";
import { asksForPromise, detectLanguage, isAbusive, isGreeting, isOffTopic, isStop } from "./safety.js";
import type { Conversation, ConversationLanguage, Message, NdrReason } from "./types.js";

type PincodeChecker = { checkPincode(pincode: string): Promise<unknown> };

export class ConversationOrchestrator {
  constructor(
    private readonly repository: ConversationRepository,
    private readonly actions: DeliveryActionService,
    private readonly pincodeChecker: PincodeChecker,
    private readonly intentExtractor: IntentExtractor = new DisabledIntentExtractor(),
    private readonly now: () => Date = () => new Date()
  ) {}

  async start(input: { awb: string; reason: NdrReason; encryptedTmsKey: string; language?: ConversationLanguage; city?: string }): Promise<{ conversation: Conversation; messages: Message[] }> {
    const timestamp = this.now();
    const language = input.language ?? "en";
    const conversation: Conversation = {
      id: randomUUID(), awb: input.awb, reason: input.reason, language, customerCity: input.city ?? "", state: input.reason === "ADDRESS_ISSUE" ? "COLLECTING_ADDRESS" : "OPEN",
      pendingOutcome: null, reattemptDraft: null, encryptedTmsKey: input.encryptedTmsKey, optedOutAt: null, owner: "AUTOMATION", createdAt: timestamp, updatedAt: timestamp
    };
    const message: Message = { id: randomUUID(), conversationId: conversation.id, direction: "OUTBOUND", text: openingMessage(language, input.reason), createdAt: timestamp };
    await this.repository.create(conversation, message);
    return { conversation, messages: [message] };
  }

  async receive(conversationId: string, text: string): Promise<Message[]> {
    const conversation = await this.repository.get(conversationId);
    if (!conversation) throw new Error("Conversation not found");
    if (conversation.owner === "HUMAN" || conversation.state === "HUMAN_OWNED" || conversation.state === "RESOLVED" || conversation.state === "CLOSED_POLITELY" || conversation.state === "PENDING_WRITE") return [];
    const inbound: Message = { id: randomUUID(), conversationId, direction: "INBOUND", text, createdAt: this.now() };
    await this.repository.addMessage(inbound);

    if (conversation.state === "OPTED_OUT") return [];
    conversation.language = detectLanguage(text, conversation.language);
    let response: string;
    if (isStop(text)) {
      await this.actions.execute(conversation.awb, "OPT_OUT", {});
      conversation.state = "OPTED_OUT";
      conversation.optedOutAt = this.now();
      response = messageFor(conversation.language, "optOut");
    } else if (isAbusive(text)) {
      conversation.state = "CLOSED_POLITELY";
      response = messageFor(conversation.language, "close");
    } else if (asksForPromise(text)) {
      response = messageFor(conversation.language, "noPromise");
    } else if (isGreeting(text)) {
      response = "Hi! I can help reschedule this delivery, update the address, switch to prepaid, or arrange a return. What would you prefer?";
    } else if (isOffTopic(text)) {
      response = messageFor(conversation.language, "redirect");
    } else if (conversation.state === "AWAITING_CONFIRMATION" && conversation.pendingOutcome && isAffirmative(text)) {
      const result = await this.actions.execute(conversation.awb, conversation.pendingOutcome.type, conversation.pendingOutcome.payload);
      if (result.status === "SUCCEEDED") {
        conversation.state = "RESOLVED";
        response = messageFor(conversation.language, "resolved");
      } else {
        conversation.state = "PENDING_WRITE";
        response = "We have received your request and are confirming the delivery update."
      }
    } else {
      let outcome = extractOutcome(text, this.now(), conversation.customerCity);
      if (!outcome) {
        const partial = extractReattemptDraft(text, this.now());
        if (partial.date || partial.slot) {
          const draft = {
            date: partial.date ?? conversation.reattemptDraft?.date ?? null,
            slot: partial.slot ?? conversation.reattemptDraft?.slot ?? null
          };
          if (draft.date) {
            try {
              validateReattempt({ date: draft.date, slot: "morning" }, this.now());
            } catch {
              conversation.reattemptDraft = null;
              response = "That date is not available. Please choose a date from today to the next 3 days, excluding Sunday.";
              conversation.updatedAt = this.now();
              await this.repository.save(conversation);
              const outbound: Message = { id: randomUUID(), conversationId, direction: "OUTBOUND", text: response, createdAt: this.now() };
              await this.repository.addMessage(outbound);
              return [outbound];
            }
          }
          conversation.reattemptDraft = draft;
          if (draft.date && draft.slot) outcome = { type: "REATEMPT", payload: { date: draft.date, slot: draft.slot } };
          else {
            response = draft.date
              ? `Got it — ${friendlyDate(draft.date)}. Please choose morning, afternoon, or evening.`
              : `Morning, afternoon, or evening works. Please choose a date from today to the next 3 days (not Sunday).`;
            conversation.updatedAt = this.now();
            await this.repository.save(conversation);
            const outbound: Message = { id: randomUUID(), conversationId, direction: "OUTBOUND", text: response, createdAt: this.now() };
            await this.repository.addMessage(outbound);
            return [outbound];
          }
        }
      }
      if (!outcome) {
        const extracted = await this.intentExtractor.extract({ text, reason: conversation.reason, language: conversation.language, todayIst: istDate(this.now()) });
        if (extracted?.intent === "prepaid") outcome = { type: "PREPAID", payload: { mode: "prepaid" } };
        if (extracted?.intent === "rto") outcome = { type: "RTO", payload: { reason: "Customer requested return" } };
        if (extracted?.intent === "reattempt") {
          conversation.language = extracted.language;
          const draft = { date: extracted.date ?? conversation.reattemptDraft?.date ?? null, slot: extracted.slot ?? conversation.reattemptDraft?.slot ?? null };
          conversation.reattemptDraft = draft;
          if (draft.date && draft.slot) outcome = { type: "REATEMPT", payload: { date: draft.date, slot: draft.slot } };
          else {
            response = draft.date ? "Please choose morning, afternoon, or evening for the delivery." : messageFor(conversation.language, "needSlot");
            conversation.updatedAt = this.now();
            await this.repository.save(conversation);
            const outbound: Message = { id: randomUUID(), conversationId, direction: "OUTBOUND", text: response, createdAt: this.now() };
            await this.repository.addMessage(outbound);
            return [outbound];
          }
        }
      }
      if (!outcome) {
        response = conversation.state === "COLLECTING_ADDRESS" ? messageFor(conversation.language, "needAddress") : messageFor(conversation.language, "needSlot");
      } else {
        if (outcome.type === "REATEMPT") {
          try {
            validateReattempt(outcome.payload, this.now());
          } catch {
            conversation.reattemptDraft = null;
            response = messageFor(conversation.language, "needSlot");
            conversation.updatedAt = this.now();
            await this.repository.save(conversation);
            const outbound: Message = { id: randomUUID(), conversationId, direction: "OUTBOUND", text: response, createdAt: this.now() };
            await this.repository.addMessage(outbound);
            return [outbound];
          }
        }
        if (outcome.type === "ADDRESS_UPDATE") {
          const pincodeResult = await this.pincodeChecker.checkPincode(outcome.payload.pincode);
          if (!isServiceable(pincodeResult)) {
            response = messageFor(conversation.language, "needPincode");
            conversation.updatedAt = this.now();
            await this.repository.save(conversation);
            const outbound: Message = { id: randomUUID(), conversationId, direction: "OUTBOUND", text: response, createdAt: this.now() };
            await this.repository.addMessage(outbound);
            return [outbound];
          }
        }
        conversation.pendingOutcome = outcome;
        conversation.reattemptDraft = null;
        conversation.state = "AWAITING_CONFIRMATION";
        response = messageFor(conversation.language, "confirm", { summary: summarize(outcome) });
      }
    }
    conversation.updatedAt = this.now();
    await this.repository.save(conversation);
    const outbound: Message = { id: randomUUID(), conversationId, direction: "OUTBOUND", text: response, createdAt: this.now() };
    await this.repository.addMessage(outbound);
    return [outbound];
  }
}

function istDate(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value;
  return `${value("year")}-${value("month")}-${value("day")}`;
}

function friendlyDate(date: string): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "long" }).format(new Date(`${date}T00:00:00.000Z`));
}

function isServiceable(result: unknown): boolean {
  if (result && typeof result === "object" && "serviceable" in result) return (result as { serviceable?: unknown }).serviceable === true;
  return false;
}

function summarize(outcome: NonNullable<Conversation["pendingOutcome"]>): string {
  if (outcome.type === "REATEMPT") return `delivery on ${outcome.payload.date}, ${outcome.payload.slot}`;
  if (outcome.type === "ADDRESS_UPDATE") return `address ${outcome.payload.line1}, near ${outcome.payload.landmark}, ${outcome.payload.city} ${outcome.payload.pincode}`;
  if (outcome.type === "PREPAID") return "change payment mode to prepaid";
  return "return this order";
}
