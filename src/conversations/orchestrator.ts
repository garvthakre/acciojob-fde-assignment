import { randomUUID } from "node:crypto";
import type { DeliveryActionService } from "../actions/action-service.js";
import { openingMessage, messageFor } from "./copy.js";
import { extractOutcome, isAffirmative } from "./parse.js";
import type { ConversationRepository } from "./repository.js";
import { asksForPromise, detectLanguage, isAbusive, isOffTopic, isStop } from "./safety.js";
import type { Conversation, ConversationLanguage, Message, NdrReason } from "./types.js";

type PincodeChecker = { checkPincode(pincode: string): Promise<unknown> };

export class ConversationOrchestrator {
  constructor(
    private readonly repository: ConversationRepository,
    private readonly actions: DeliveryActionService,
    private readonly pincodeChecker: PincodeChecker,
    private readonly now: () => Date = () => new Date()
  ) {}

  async start(input: { awb: string; reason: NdrReason; encryptedTmsKey: string; language?: ConversationLanguage; city?: string }): Promise<{ conversation: Conversation; messages: Message[] }> {
    const timestamp = this.now();
    const language = input.language ?? "en";
    const conversation: Conversation = {
      id: randomUUID(), awb: input.awb, reason: input.reason, language, customerCity: input.city ?? "", state: input.reason === "ADDRESS_ISSUE" ? "COLLECTING_ADDRESS" : "OPEN",
      pendingOutcome: null, encryptedTmsKey: input.encryptedTmsKey, optedOutAt: null, owner: "AUTOMATION", createdAt: timestamp, updatedAt: timestamp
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
      const outcome = extractOutcome(text, this.now(), conversation.customerCity);
      if (!outcome) {
        response = conversation.state === "COLLECTING_ADDRESS" ? messageFor(conversation.language, "needAddress") : messageFor(conversation.language, "needSlot");
      } else {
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
