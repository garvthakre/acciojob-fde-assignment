import { randomUUID } from "node:crypto";
import type { DeliveryActionService } from "../actions/action-service.js";
import { redactForLlm, type ChatHistoryTurn, type GroundedAnswer, type GroundedFact, type IntentExtractor } from "../ai/intent-extractor.js";
import { DisabledIntentExtractor } from "../ai/intent-extractor.js";
import { validateReattempt } from "../actions/validation.js";
import { formatOutcomeSummary, openingMessage, messageFor } from "./copy.js";
import { extractAddressDraft, extractOutcome, extractReattemptDraft, isAffirmative, isAnySlot, isNegative } from "./parse.js";
import type { ConversationRepository } from "./repository.js";
import { asksForPromise, containsForbiddenPromise, detectLanguage, isAbusive, isGreeting, isOffTopic, isStop } from "./safety.js";
import type { Conversation, ConversationLanguage, Message, NdrReason } from "./types.js";
import type { Shipment } from "../tms/types.js";

type PincodeChecker = {
  checkPincode(pincode: string): Promise<unknown>;
  getShipment(awb: string): Promise<Shipment>;
};
type OptOutIncompleteHook = (input: { awb: string; conversationId: string; status: string; actionId: string; error: string | null }) => Promise<void>;

export class ConversationOrchestrator {
  constructor(
    private readonly repository: ConversationRepository,
    private readonly actions: DeliveryActionService,
    private readonly pincodeChecker: PincodeChecker,
    private readonly intentExtractor: IntentExtractor = new DisabledIntentExtractor(),
    private readonly now: () => Date = () => new Date(),
    private readonly onOptOutIncomplete?: OptOutIncompleteHook
  ) {}

  async start(input: { awb: string; brand?: string; productName?: string | null; attemptedAt?: Date | null; reason: NdrReason; encryptedTmsKey: string; language?: ConversationLanguage; city?: string }): Promise<{ conversation: Conversation; messages: Message[] }> {
    const timestamp = this.now();
    const language = input.language ?? "en";
    const conversation: Conversation = {
      id: randomUUID(), awb: input.awb, brand: input.brand ?? "your brand", productName: input.productName ?? null, attemptedAt: input.attemptedAt ?? null, reason: input.reason, language, customerCity: input.city ?? "", state: input.reason === "ADDRESS_ISSUE" ? "COLLECTING_ADDRESS" : "OPEN",
      pendingOutcome: null, reattemptDraft: null, addressDraft: null, encryptedTmsKey: input.encryptedTmsKey, optedOutAt: null, owner: "AUTOMATION", createdAt: timestamp, updatedAt: timestamp
    };
    const message: Message = { id: randomUUID(), conversationId: conversation.id, direction: "OUTBOUND", text: openingMessage(language, conversation), createdAt: timestamp };
    await this.repository.create(conversation, message);
    return { conversation, messages: [message] };
  }

  async receive(conversationId: string, text: string): Promise<Message[]> {
    const conversation = await this.repository.get(conversationId);
    if (!conversation) throw new Error("Conversation not found");
    if (conversation.owner === "HUMAN" || conversation.state === "HUMAN_OWNED" || conversation.state === "RESOLVED" || conversation.state === "CLOSED_POLITELY" || conversation.state === "PENDING_WRITE") return [];
    const priorMessages = await this.repository.listMessages(conversationId);
    const recentMessages: ChatHistoryTurn[] = priorMessages.slice(-4).map((message) => ({
      role: message.direction === "INBOUND" ? "customer" : "agent",
      text: message.text
    }));
    const inbound: Message = { id: randomUUID(), conversationId, direction: "INBOUND", text, createdAt: this.now() };
    await this.repository.addMessage(inbound);

    if (conversation.state === "OPTED_OUT") return [];
    conversation.language = detectLanguage(text, conversation.language);
    let response: string;
    if (isStop(text)) {
      const optOutResult = await this.actions.execute(conversation.awb, "OPT_OUT", {});
      if (optOutResult.status !== "SUCCEEDED") {
        await this.onOptOutIncomplete?.({
          awb: conversation.awb,
          conversationId,
          status: optOutResult.status,
          actionId: optOutResult.id,
          error: optOutResult.lastError
        });
      }
      conversation.state = "OPTED_OUT";
      conversation.optedOutAt = this.now();
      response = messageFor(conversation.language, "optOut");
    } else if (isAbusive(text)) {
      conversation.state = "CLOSED_POLITELY";
      response = messageFor(conversation.language, "close");
    } else if (asksForPromise(text)) {
      response = messageFor(conversation.language, "noPromise");
    } else if (isProductQuestion(text)) {
      response = await this.answerProductQuestion(conversation, text, recentMessages);
    } else if (isAttemptTimeQuestion(text)) {
      response = attemptTimeAnswer(conversation.attemptedAt, conversation.language);
    } else if (isGreeting(text)) {
      response = await this.compose(
        conversation,
        "Greet the customer briefly and ask how you can help with this delivery.",
        [reasonFact(conversation.reason)],
        messageFor(conversation.language, "redirect"),
        text,
        recentMessages
      );
    } else if (isOffTopic(text)) {
      response = messageFor(conversation.language, "redirect");
    } else if (conversation.state === "AWAITING_CONFIRMATION" && conversation.pendingOutcome && isAffirmative(text)) {
      const result = await this.actions.execute(conversation.awb, conversation.pendingOutcome.type, conversation.pendingOutcome.payload);
      if (result.status === "SUCCEEDED") {
        conversation.state = "RESOLVED";
        response = messageFor(conversation.language, "resolved");
      } else {
        conversation.state = "PENDING_WRITE";
        response = messageFor(conversation.language, "pendingWrite");
      }
    } else if (conversation.state === "AWAITING_CONFIRMATION" && conversation.pendingOutcome && isNegative(text)) {
      const previousType = conversation.pendingOutcome.type;
      conversation.pendingOutcome = null;
      conversation.state = previousType === "ADDRESS_UPDATE" ? "COLLECTING_ADDRESS" : "OPEN";
      response = messageFor(conversation.language, "confirmCancelled");
    } else {
      let outcome = extractOutcome(text, this.now(), conversation.customerCity);
      if (!outcome && (conversation.state === "COLLECTING_ADDRESS" || conversation.addressDraft || /\b(flat|house|plot|street|sector|nagar|colony|apartments?|address)\b|पता|முகவரி/iu.test(text))) {
        const partialAddress = extractAddressDraft(text, conversation.customerCity);
        const hasAddressInput = Boolean(partialAddress.line1 || partialAddress.landmark || (conversation.addressDraft && partialAddress.pincode));
        if (hasAddressInput) {
          const merged = {
            line1: partialAddress.line1 ?? conversation.addressDraft?.line1 ?? null,
            landmark: partialAddress.landmark ?? conversation.addressDraft?.landmark ?? null,
            city: partialAddress.city ?? conversation.addressDraft?.city ?? conversation.customerCity,
            pincode: partialAddress.pincode ?? conversation.addressDraft?.pincode ?? null
          };
          conversation.reattemptDraft = null;
          conversation.addressDraft = merged;
          conversation.state = "COLLECTING_ADDRESS";
          if (merged.line1 && merged.landmark && merged.pincode) {
            outcome = {
              type: "ADDRESS_UPDATE",
              payload: { line1: merged.line1, landmark: merged.landmark, city: merged.city ?? conversation.customerCity, pincode: merged.pincode }
            };
          } else {
            return this.persistAndReply(
              conversation,
              messageFor(conversation.language, merged.line1 && merged.landmark ? "needPincode" : "needAddress")
            );
          }
        }
      }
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
              conversation.state = "COLLECTING_REATTEMPT";
              return this.persistAndReply(conversation, messageFor(conversation.language, "invalidDate"));
            }
          }
          conversation.reattemptDraft = draft;
          if (draft.date && draft.slot) outcome = { type: "REATEMPT", payload: { date: draft.date, slot: draft.slot } };
          else {
            conversation.state = "COLLECTING_REATTEMPT";
            response = draft.date
              ? messageFor(conversation.language, isAnySlot(text) ? "anySlotForDate" : "needSlotForDate", { date: friendlyDate(draft.date, conversation.language) })
              : messageFor(conversation.language, "needDateForSlot", { slot: localizedSlot(draft.slot!, conversation.language) });
            return this.persistAndReply(conversation, response);
          }
        }
      }
      if (!outcome && isAnySlot(text)) {
        if (conversation.reattemptDraft?.date) {
          conversation.state = "COLLECTING_REATTEMPT";
          return this.persistAndReply(
            conversation,
            messageFor(conversation.language, "anySlotForDate", { date: friendlyDate(conversation.reattemptDraft.date, conversation.language) })
          );
        }
        return this.persistAndReply(conversation, messageFor(conversation.language, "needSlot"));
      }
      if (!outcome) {
        const extracted = await this.intentExtractor.extract({
          text,
          reason: conversation.reason,
          language: conversation.language,
          todayIst: istDate(this.now()),
          state: conversation.state,
          knownDate: conversation.reattemptDraft?.date,
          knownSlot: conversation.reattemptDraft?.slot,
          recentMessages
        });
        if (extracted) conversation.language = extracted.language;
        const looksLikeShipmentQuestion = isSpecificShipmentFactQuestion(text);
        const isShipmentQuestion = extracted?.intent === "shipment_question" ||
          (looksLikeShipmentQuestion && (extracted?.intent === "unknown" || extracted?.intent === "ask_options" || extracted === null));
        if (isShipmentQuestion) {
          let shipment: Shipment;
          try {
            shipment = await this.pincodeChecker.getShipment(conversation.awb);
          } catch {
            console.warn("[ConversationOrchestrator] Shipment question lookup failed");
            conversation.state = "HUMAN_QUEUE";
            return this.persistAndReply(conversation, messageFor(conversation.language, "humanQueue"));
          }
          const facts = shipment.awb === conversation.awb
            ? shipmentQuestionFacts(conversation, shipment)
            : [];
          const answer = await this.intentExtractor.answerQuestion?.({
            language: conversation.language,
            question: text,
            facts,
            recentMessages
          });
          if (isGroundedAnswer(answer, facts)) {
            return this.persistAndReply(conversation, answer.text);
          }
          return this.persistAndReply(conversation, shipmentQuestionUnavailable(conversation.language));
        }
        if (extracted?.intent === "explain_issue") {
          response = await this.compose(
            conversation,
            "Explain the delivery issue clearly in the requested language, then offer the supported next steps.",
            [reasonFact(conversation.reason), `Brand: ${conversation.brand}`, conversation.productName ? `Product: ${conversation.productName}` : ""].filter(Boolean),
            messageFor(conversation.language, "redirect"),
            text,
            recentMessages
          );
          return this.persistAndReply(conversation, response);
        }
        if (extracted?.intent === "ask_options" || extracted?.intent === "clarification" || extracted?.intent === "unknown") {
          const goal = conversation.reattemptDraft?.date
            ? "Keep the already selected delivery date and politely ask the customer to choose morning, afternoon, or evening slot."
            : "Clarify how you can help with this delivery without repeating a prior apology. Ask one short question.";
          const fallback = conversation.reattemptDraft?.date
            ? messageFor(conversation.language, "anySlotForDate", { date: friendlyDate(conversation.reattemptDraft.date, conversation.language) })
            : messageFor(conversation.language, "redirect");
          response = await this.compose(conversation, goal, [reasonFact(conversation.reason)], fallback, text, recentMessages);
          return this.persistAndReply(conversation, response);
        }
        if (extracted?.intent === "human_handoff") {
          conversation.state = "HUMAN_QUEUE";
          response = await this.compose(
            conversation,
            "Tell the customer that a support teammate will take over. Do not promise a specific time.",
            [],
            messageFor(conversation.language, "humanQueue"),
            text,
            recentMessages
          );
          return this.persistAndReply(conversation, response);
        }
        if (extracted?.intent === "address_update") {
          conversation.reattemptDraft = null;
          conversation.state = "COLLECTING_ADDRESS";
          response = await this.compose(
            conversation,
            "Ask for the corrected delivery address fields (house/flat, landmark, city, 6-digit pincode) needed to proceed.",
            [],
            messageFor(conversation.language, "needAddress"),
            text,
            recentMessages
          );
          return this.persistAndReply(conversation, response);
        }
        if (extracted?.intent === "prepaid") outcome = { type: "PREPAID", payload: { mode: "prepaid" } };
        if (extracted?.intent === "rto") outcome = { type: "RTO", payload: { reason: "Customer requested return" } };
        if (extracted?.intent === "reattempt") {
          conversation.language = extracted.language;
          const draft = { date: extracted.date ?? conversation.reattemptDraft?.date ?? null, slot: extracted.slot ?? conversation.reattemptDraft?.slot ?? null };
          conversation.reattemptDraft = draft;
          if (draft.date && draft.slot) outcome = { type: "REATEMPT", payload: { date: draft.date, slot: draft.slot } };
          else {
            conversation.state = "COLLECTING_REATTEMPT";
            response = draft.date
              ? messageFor(conversation.language, isAnySlot(text) ? "anySlotForDate" : "needSlotForDate", { date: friendlyDate(draft.date, conversation.language) })
              : messageFor(conversation.language, "needSlot");
            return this.persistAndReply(conversation, response);
          }
        }
      }
      if (!outcome) {
        if (conversation.state === "AWAITING_CONFIRMATION" && conversation.pendingOutcome) {
          response = messageFor(conversation.language, "confirm", { summary: formatOutcomeSummary(conversation.pendingOutcome, conversation.language) });
        } else if (conversation.state === "COLLECTING_ADDRESS") {
          response = messageFor(conversation.language, conversation.addressDraft?.line1 && conversation.addressDraft?.landmark ? "needPincode" : "needAddress");
        } else if (conversation.reattemptDraft?.date) {
          response = messageFor(conversation.language, "needSlotForDate", { date: friendlyDate(conversation.reattemptDraft.date, conversation.language) });
        } else if (conversation.reattemptDraft?.slot) {
          response = messageFor(conversation.language, "needDateForSlot", { slot: localizedSlot(conversation.reattemptDraft.slot, conversation.language) });
        } else {
          response = messageFor(conversation.language, "redirect");
        }
      } else {
        if (outcome.type === "REATEMPT") {
          try {
            validateReattempt(outcome.payload, this.now());
          } catch {
            conversation.reattemptDraft = null;
            conversation.state = "COLLECTING_REATTEMPT";
            return this.persistAndReply(conversation, messageFor(conversation.language, "invalidDate"));
          }
        }
        if (outcome.type === "ADDRESS_UPDATE") {
          const pincodeResult = await this.pincodeChecker.checkPincode(outcome.payload.pincode);
          if (!isServiceable(pincodeResult)) {
            conversation.addressDraft = {
              line1: outcome.payload.line1,
              landmark: outcome.payload.landmark,
              city: outcome.payload.city,
              pincode: null
            };
            conversation.state = "COLLECTING_ADDRESS";
            return this.persistAndReply(conversation, messageFor(conversation.language, "needPincode"));
          }
        }
        conversation.pendingOutcome = outcome;
        conversation.reattemptDraft = null;
        conversation.addressDraft = null;
        conversation.state = "AWAITING_CONFIRMATION";
        response = messageFor(conversation.language, "confirm", { summary: formatOutcomeSummary(outcome, conversation.language) });
      }
    }
    return this.persistAndReply(conversation, response);
  }

  private async answerProductQuestion(
    conversation: Conversation,
    question: string,
    recentMessages: ChatHistoryTurn[]
  ): Promise<string> {
    let shipment: Shipment | null = null;
    try {
      const result = await this.pincodeChecker.getShipment(conversation.awb);
      if (result.awb === conversation.awb) shipment = result;
    } catch {
      console.warn("[ConversationOrchestrator] Product details lookup failed");
    }

    const facts = [
      { id: "shipment.brand", label: "Brand", value: conversation.brand },
      ...productQuestionFacts(conversation, shipment)
    ];
    const answer = await this.intentExtractor.answerQuestion?.({
      language: conversation.language,
      question,
      facts,
      recentMessages
    });
    if (isGroundedAnswer(answer, facts)) return answer.text;
    return productQuestionAnswer(conversation.productName, conversation.brand, conversation.language);
  }

  private async persistAndReply(conversation: Conversation, response: string): Promise<Message[]> {
    conversation.updatedAt = this.now();
    await this.repository.save(conversation);
    const outbound: Message = { id: randomUUID(), conversationId: conversation.id, direction: "OUTBOUND", text: response, createdAt: this.now() };
    await this.repository.addMessage(outbound);
    return [outbound];
  }

  private async compose(
    conversation: Conversation,
    goal: string,
    facts: string[],
    fallback: string,
    customerMessage: string,
    recentMessages: ChatHistoryTurn[]
  ): Promise<string> {
    const composed = await this.intentExtractor.compose?.({
      language: conversation.language,
      goal,
      facts,
      allowedOptions: ["reschedule delivery", "update address", "switch to prepaid", "return order"],
      state: conversation.state,
      knownDate: conversation.reattemptDraft?.date ?? null,
      knownSlot: conversation.reattemptDraft?.slot ?? null,
      customerMessage,
      recentMessages
    });
    if (!composed || containsForbiddenPromise(composed)) return fallback;
    return composed;
  }
}

function istDate(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value;
  return `${value("year")}-${value("month")}-${value("day")}`;
}

function friendlyDate(date: string, language: ConversationLanguage): string {
  const locale = language === "hi" ? "hi-IN" : language === "ta" ? "ta-IN" : "en-IN";
  return new Intl.DateTimeFormat(locale, { timeZone: "Asia/Kolkata", day: "numeric", month: "long" }).format(new Date(`${date}T00:00:00.000Z`));
}

function localizedSlot(slot: "morning" | "afternoon" | "evening", language: ConversationLanguage): string {
  if (language === "hi") return slot === "morning" ? "सुबह" : slot === "afternoon" ? "दोपहर" : "शाम";
  if (language === "ta") return slot === "morning" ? "காலை" : slot === "afternoon" ? "மதியம்" : "மாலை";
  return slot.charAt(0).toUpperCase() + slot.slice(1);
}

function isServiceable(result: unknown): boolean {
  if (result && typeof result === "object" && "serviceable" in result) return (result as { serviceable?: unknown }).serviceable === true;
  return false;
}

function reasonFact(reason: NdrReason): string {
  if (reason === "CUSTOMER_NOT_REACHABLE") return "The courier could not reach the customer during the delivery attempt.";
  if (reason === "ADDRESS_ISSUE") return "The delivery needs corrected address details.";
  if (reason === "COD_NOT_READY") return "Cash payment could not be collected at delivery.";
  if (reason === "CUSTOMER_REFUSED") return "The order was marked as refused during delivery.";
  return "The customer requested a later delivery.";
}

function shipmentQuestionFacts(conversation: Conversation, shipment: Shipment): GroundedFact[] {
  const facts: GroundedFact[] = [
    { id: "ndr.reason", label: "Recorded delivery issue", value: reasonFact(conversation.reason) },
    { id: "shipment.brand", label: "Brand", value: conversation.brand },
    ...productQuestionFacts(conversation, shipment)
  ];
  if (conversation.attemptedAt && Number.isFinite(conversation.attemptedAt.getTime())) {
    facts.push({ id: "ndr.attempted_at", label: "Recorded delivery-attempt timestamp (UTC)", value: conversation.attemptedAt.toISOString() });
  }
  if (isSafeTmsValue(shipment.status)) {
    facts.push({ id: "shipment.status", label: "Current shipment status", value: shipment.status });
  }

  const nextAttempt = shipment.next_attempt;
  if (nextAttempt && typeof nextAttempt === "object") {
    const date = "date" in nextAttempt && typeof nextAttempt.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(nextAttempt.date)
      ? nextAttempt.date
      : null;
    const slot = "slot" in nextAttempt && typeof nextAttempt.slot === "string" && /^(morning|afternoon|evening)$/i.test(nextAttempt.slot)
      ? nextAttempt.slot
      : null;
    if (date) facts.push({ id: "shipment.next_attempt.date", label: "Scheduled next-attempt date", value: date });
    if (slot) facts.push({ id: "shipment.next_attempt.slot", label: "Scheduled next-attempt time window", value: slot });
  }

  if (isSafeTmsValue(shipment.payment_mode)) {
    facts.push({ id: "shipment.payment_mode", label: "Current payment mode", value: shipment.payment_mode });
  }

  for (const [index, entry] of (shipment.timeline ?? []).slice(-10).entries()) {
    const event = entry.event;
    const at = entry.at;
    if (typeof event !== "string" || !/^[A-Z0-9_]{1,60}$/.test(event)) continue;
    facts.push({ id: `shipment.timeline.${index}.event`, label: "Recorded shipment timeline event", value: event });
    if (typeof at === "string" && Number.isFinite(Date.parse(at))) {
      facts.push({ id: `shipment.timeline.${index}.at`, label: `Timestamp for timeline event ${event} (UTC)`, value: new Date(at).toISOString() });
    }
  }
  return facts;
}

const productFieldDefinitions: Array<{ key: string; label: string; aliases: string[] }> = [
  { key: "name", label: "Product name", aliases: ["name", "title", "product_name", "product_title", "item_name"] },
  { key: "brand", label: "Product brand", aliases: ["brand"] },
  { key: "manufacturer", label: "Manufacturer", aliases: ["manufacturer", "maker"] },
  { key: "description", label: "Product description", aliases: ["description", "product_description"] },
  { key: "sku", label: "SKU or product code", aliases: ["sku", "product_sku", "product_code", "item_code"] },
  { key: "variant", label: "Product variant", aliases: ["variant", "variant_name", "option"] },
  { key: "size", label: "Product size", aliases: ["size", "product_size"] },
  { key: "color", label: "Product color", aliases: ["color", "colour"] },
  { key: "model", label: "Product model", aliases: ["model", "model_number"] },
  { key: "category", label: "Product category", aliases: ["category", "product_type"] },
  { key: "material", label: "Product material", aliases: ["material", "fabric"] },
  { key: "quantity", label: "Quantity", aliases: ["quantity", "qty"] },
  { key: "unit_price", label: "Unit price", aliases: ["unit_price", "price"] },
  { key: "currency", label: "Price currency", aliases: ["currency"] },
  { key: "weight", label: "Product weight", aliases: ["weight"] },
  { key: "dimensions", label: "Product dimensions", aliases: ["dimensions"] }
];

function productQuestionFacts(conversation: Conversation, shipment: Shipment | null): GroundedFact[] {
  const records = productRecords(shipment);
  const facts: GroundedFact[] = [];

  records.forEach((record, index) => {
    for (const field of productFieldDefinitions) {
      const value = productFieldValue(record, field);
      if (!value) continue;
      facts.push({
        id: `shipment.product.${index}.${field.key}`,
        label: records.length > 1 ? `Item ${index + 1} ${field.label.toLowerCase()}` : field.label,
        value
      });
    }
  });

  if (conversation.productName && !facts.some((fact) => fact.id.endsWith(".name"))) {
    const value = safeProductText(conversation.productName);
    if (value) facts.unshift({ id: "shipment.product.0.name", label: "Product name", value });
  }
  return facts;
}

function productRecords(shipment: Shipment | null): Array<Record<string, unknown>> {
  if (!shipment) return [];
  const containers = [shipment, asRecord(shipment.order)].filter((value): value is Record<string, unknown> => value !== null);
  for (const container of containers) {
    for (const key of ["items", "products"]) {
      const records = asRecordArray(container[key]);
      if (records.length > 0) return records;
    }
    for (const key of ["item", "product"]) {
      const record = asRecord(container[key]);
      if (record) return [record];
    }
  }
  return [];
}

function productFieldValue(record: Record<string, unknown>, field: { key: string; aliases: string[] }): string | null {
  let value = findAliasedValue(record, field.aliases);
  if (value === undefined && field.key !== "variant") {
    for (const key of ["variant", "attributes", "options"]) {
      const nested = asRecord(record[key]);
      if (!nested) continue;
      value = findAliasedValue(nested, field.aliases);
      if (value !== undefined) break;
    }
  }
  if (field.key === "variant" && typeof value === "object" && value !== null && !Array.isArray(value)) {
    const variant = asRecord(value);
    if (!variant) return null;
    const parts = ["name", "size", "color", "colour", "model"]
      .map((key) => safeProductText(variant[key]))
      .filter((part): part is string => part !== null);
    return parts.length > 0 ? parts.join(", ") : null;
  }
  return safeProductText(value);
}

function findAliasedValue(record: Record<string, unknown>, aliases: string[]): unknown {
  const normalizedAliases = new Set(aliases.map(normalizeFieldName));
  return Object.entries(record).find(([key]) => normalizedAliases.has(normalizeFieldName(key)))?.[1];
}

function asRecordArray(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.map(asRecord).filter((record): record is Record<string, unknown> => record !== null)
    : [];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function normalizeFieldName(value: string): string {
  return value.toLowerCase().replace(/[_\-\s]/g, "");
}

function safeProductText(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (typeof value === "number" && !Number.isFinite(value)) return null;
  const text = String(value).replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 500);
  return text ? redactForLlm(text) : null;
}

function isGroundedAnswer(answer: GroundedAnswer | null | undefined, facts: GroundedFact[]): answer is GroundedAnswer {
  return Boolean(
    answer?.answerable &&
    answer.text &&
    answer.factIds.length > 0 &&
    answer.factIds.every((id) => facts.some((fact) => fact.id === id)) &&
    !containsForbiddenPromise(answer.text)
  );
}

function isSafeTmsValue(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z0-9 _-]{1,60}$/i.test(value);
}

function shipmentQuestionUnavailable(language: ConversationLanguage): string {
  if (language === "hi") return "मुझे उपलब्ध शिपमेंट रिकॉर्ड में इस सवाल का जवाब देने वाली जानकारी नहीं मिली। मैं अनुमान नहीं लगाऊँगा।";
  if (language === "ta") return "கிடைக்கும் ஷிப்மென்ட் பதிவில் இதற்கான தகவல் இல்லை. நான் ஊகித்துச் சொல்ல மாட்டேன்.";
  if (language === "hinglish") return "Main available shipment details se is baat ki pushti nahi kar paaya, isliye andaza nahi lagaunga.";
  return "I couldn't verify that detail from the available shipment data, so I won't guess.";
}

function isAttemptTimeQuestion(text: string): boolean {
  return /\b(?:what\s+time|at\s+what\s+time|kitne\s+baje|kis\s+(?:samay|waqt))\b|कितने\s+बजे|किस\s+समय|किस\s+वक्त|எத்தனை\s+மணிக்கு/iu.test(text);
}

function isProductQuestion(text: string): boolean {
  return /\b(?:delivery|order|parcel)\s*(?:mein|me|m)?\s*(?:kya|kaunsa|kaunsi)\b|\b(?:what|which)\s+(?:item|product|order)\b|\bwhat\s+(?:was|is)\s+(?:in|for)\s+(?:the\s+)?(?:delivery|order|parcel)\b|डिलीवरी\s+में\s+क्या|ऑर्डर\s+में\s+क्या|என்ன\s+பொருள்/iu.test(text);
}

function productQuestionAnswer(productName: string | null, brand: string, language: ConversationLanguage): string {
  if (!productName) {
    if (language === "hi") return "मुझे उपलब्ध रिकॉर्ड में ऑर्डर के सामान का नाम नहीं मिला, इसलिए मैं अनुमान नहीं लगाऊँगा।";
    if (language === "ta") return "கிடைக்கும் பதிவில் ஆர்டர் பொருளின் பெயர் இல்லை; அதனால் நான் ஊகிக்க மாட்டேன்.";
    if (language === "hinglish") return "Available record mein order ke item ka naam nahi hai, isliye main andaza nahi lagaunga.";
    return "The available record doesn't include the item name, so I won't guess.";
  }
  const brandedProduct = brand && brand !== "your brand" ? `${brand} ${productName}` : productName;
  if (language === "hi") return `आपके ऑर्डर में ${brandedProduct} है। डिलीवरी अभी पूरी नहीं हुई है।`;
  if (language === "ta") return `உங்கள் ஆர்டரில் ${brandedProduct} உள்ளது. டெலிவரி இன்னும் முடிக்கப்படவில்லை.`;
  if (language === "hinglish") return `Aapke order mein ${brandedProduct} hai. Delivery abhi complete nahi hui hai.`;
  return `Your order is for ${brandedProduct}. The delivery has not been completed yet.`;
}

function attemptTimeAnswer(attemptedAt: Date | null, language: ConversationLanguage): string {
  if (!attemptedAt || !Number.isFinite(attemptedAt.getTime())) {
    if (language === "hi") return "TMS रिकॉर्ड में डिलीवरी प्रयास का सही समय उपलब्ध नहीं है, इसलिए मैं अनुमान नहीं लगाऊँगा।";
    if (language === "ta") return "TMS பதிவில் டெலிவரி முயற்சியின் சரியான நேரம் இல்லை; அதனால் நான் ஊகித்துச் சொல்ல மாட்டேன்.";
    if (language === "hinglish") return "TMS record mein delivery attempt ka exact time available nahi hai, isliye main andaza nahi lagaunga.";
    return "The TMS record doesn't include the exact delivery-attempt time, so I won't guess.";
  }
  const date = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    year: "numeric"
  }).format(attemptedAt);
  const time = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
    hour12: true
  }).format(attemptedAt).toUpperCase();
  if (language === "hi") return `TMS रिकॉर्ड के अनुसार, डिलीवरी का प्रयास ${date} को ${time} IST पर दर्ज है।`;
  if (language === "ta") return `TMS பதிவின்படி, டெலிவரி முயற்சி ${date} அன்று ${time} IST-க்கு பதிவாகியுள்ளது.`;
  if (language === "hinglish") return `TMS record ke mutabik, delivery attempt ${date} ko ${time} IST par hua tha.`;
  return `The delivery attempt is recorded in TMS as ${date} at ${time} IST.`;
}

function isSpecificShipmentFactQuestion(text: string): boolean {
  const asksQuestion = /(?:\b(?:what|when|where|why|which|who|how|kya|kab|kahan|kyun|kyu|kaunsa|kitna|kitni|kitne|என்ன|எப்போது|எங்கே|ஏன்)\b|क्या|कब|कहाँ|क्यों|कितना|कितनी|कितने|कौन)/iu.test(text);
  const asksForShipmentFact = /(?:\b(?:status|tracking|payment|item|product|parcel|shipment|order|delivery|courier|attempt|came|arrived|happened|description|sku|variant|size|colou?r|model|category|material|quantity|price|cost|weight|dimensions)\b|டெலிவரி|கூரியர்|ஆடை|அளவு|ऑर्डर|डिलीवरी|आकार|रंग|कीमत|मूल्य)/iu.test(text);
  const asksForOptions = /\b(?:options?|reschedule|address|prepaid|return|slot)\b|पता बदल|रीशेड्यूल|முகவரி|திரும்ப/iu.test(text);
  return asksQuestion && asksForShipmentFact && !asksForOptions;
}
