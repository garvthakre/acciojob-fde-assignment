import { randomUUID } from "node:crypto";
import type { IntentExtractor } from "../ai/intent-extractor.js";
import { DrizzleActionRepository } from "../actions/drizzle-action-repository.js";
import { DeliveryActionService } from "../actions/action-service.js";
import { DrizzleConversationRepository } from "../conversations/drizzle-conversation-repository.js";
import { ConversationOrchestrator } from "../conversations/orchestrator.js";
import type { NdrReason } from "../conversations/types.js";
import type { ReturnTypeCreateDatabase } from "../db/types.js";
import { SecretBox } from "../security/secret-box.js";
import { TmsClient } from "../tms/tms-client.js";
import type { NdrEvent, PaginatedNdrResponse } from "../tms/types.js";
import { ReminderRepository } from "../reminders/reminder-repository.js";
import { ReminderWorker } from "../reminders/reminder-worker.js";

const reasons = new Set<NdrReason>(["CUSTOMER_NOT_REACHABLE", "ADDRESS_ISSUE", "FUTURE_DELIVERY_REQUESTED", "CUSTOMER_REFUSED", "COD_NOT_READY"]);

function allEvents(response: PaginatedNdrResponse): NdrEvent[] {
  return response.data ?? response.ndr ?? response.events ?? [];
}

export class EvaluationService {
  private readonly conversations: DrizzleConversationRepository;
  private readonly actions: DrizzleActionRepository;
  private readonly box: SecretBox;
  private readonly reminders: ReminderRepository;

  constructor(private readonly database: ReturnTypeCreateDatabase, private readonly tmsBaseUrl: string, encryptionKey: string, private readonly intentExtractor: IntentExtractor) {
    this.conversations = new DrizzleConversationRepository(database.db);
    this.actions = new DrizzleActionRepository(database.db);
    this.box = new SecretBox(encryptionKey);
    this.reminders = new ReminderRepository(database.db);
  }

  async start(awb: string, tmsApiKey: string) {
    const client = this.clientFor(tmsApiKey);
    const event = allEvents(await client.getNdrByAwb(awb)).find((candidate) => candidate.awb === awb);
    if (!event) throw new Error("No NDR found for AWB");
    if (!reasons.has(event.reason_code as NdrReason)) throw new Error("Unsupported NDR reason");

    const orchestrator = this.orchestrator(client);
    const result = await orchestrator.start({
      awb,
      reason: event.reason_code as NdrReason,
      encryptedTmsKey: this.box.seal(tmsApiKey),
      language: normalizeLanguage(event.customer?.preferred_language),
      city: event.address?.city
    });
    await this.reminders.schedule(randomUUID(), result.conversation.id, new Date(Date.now() + 24 * 60 * 60 * 1_000));
    return result;
  }

  async receive(conversationId: string, text: string) {
    const conversation = await this.conversations.get(conversationId);
    if (!conversation) throw new Error("Conversation not found");
    await this.reminders.cancel(conversationId);
    return this.orchestrator(this.clientFor(this.box.open(conversation.encryptedTmsKey))).receive(conversationId, text);
  }

  async messages(conversationId: string) {
    const conversation = await this.conversations.get(conversationId);
    if (!conversation) throw new Error("Conversation not found");
    return this.conversations.listMessages(conversationId);
  }

  runReminders(): Promise<number> {
    return new ReminderWorker(this.reminders, this.conversations).runOnce();
  }

  private clientFor(apiKey: string): TmsClient {
    return new TmsClient({ baseUrl: this.tmsBaseUrl, apiKey });
  }

  private orchestrator(client: TmsClient): ConversationOrchestrator {
    return new ConversationOrchestrator(this.conversations, new DeliveryActionService(this.actions, client), client, this.intentExtractor);
  }
}

function normalizeLanguage(value: string | null | undefined): "en" | "hinglish" | "hi" | "ta" | undefined {
  return value === "en" || value === "hinglish" || value === "hi" || value === "ta" ? value : undefined;
}
