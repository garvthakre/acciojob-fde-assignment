import { randomUUID } from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import type { IntentExtractor } from "../ai/intent-extractor.js";
import { DrizzleActionRepository } from "../actions/drizzle-action-repository.js";
import { DeliveryActionService } from "../actions/action-service.js";
import { AmbiguousActionRecoveryService, defaultShipmentEvidenceMatcher } from "../actions/recovery-service.js";
import { messageFor } from "../conversations/copy.js";
import { DrizzleConversationRepository } from "../conversations/drizzle-conversation-repository.js";
import { ConversationOrchestrator } from "../conversations/orchestrator.js";
import type { ConversationLanguage, NdrReason } from "../conversations/types.js";
import { conversations, ndrInbox, shipmentTimelineEvents } from "../db/schema.js";
import type { ReturnTypeCreateDatabase } from "../db/types.js";
import { SecretBox } from "../security/secret-box.js";
import { TmsClient } from "../tms/tms-client.js";
import type { NdrEvent, PaginatedNdrResponse } from "../tms/types.js";
import { ReminderRepository } from "../reminders/reminder-repository.js";
import { ReminderWorker } from "../reminders/reminder-worker.js";
import { buildShipmentEvidence } from "./evidence.js";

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
    const [inboxRecord] = await this.database.db
      .select({ cohort: ndrInbox.cohort })
      .from(ndrInbox)
      .where(eq(ndrInbox.awb, awb))
      .limit(1);
    if (inboxRecord?.cohort === "CONTROL") {
      throw new Error("Control-cohort shipment requires the existing desk workflow");
    }

    const client = this.clientFor(tmsApiKey);
    const event = allEvents(await client.getNdrByAwb(awb)).find((candidate) => candidate.awb === awb);
    if (!event) throw new Error("No NDR found for AWB");
    if (!reasons.has(event.reason_code as NdrReason)) throw new Error("Unsupported NDR reason");

    const orchestrator = this.orchestrator(client);
    const result = await orchestrator.start({
      awb,
      brand: event.brand,
      productName: event.items?.[0]?.name ?? null,
      attemptedAt: new Date(event.attempted_at),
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

  async shipmentEvidence(conversationId: string) {
    const conversation = await this.conversations.get(conversationId);
    if (!conversation) return null;
    return buildShipmentEvidence({
      source: null,
      reasonCode: conversation.reason,
      attemptedAt: conversation.attemptedAt,
      sourceCheckedAt: conversation.createdAt,
      productName: conversation.productName
    });
  }

  async reportEvidenceIssue(
    conversationId: string,
    report: { factId: "ndr.attempted_at" | "ndr.reason" | "ndr.product" | "courier_event"; reportType: "INCORRECT" | "MISSING" }
  ): Promise<boolean> {
    const conversation = await this.conversations.get(conversationId);
    if (!conversation) return false;
    const [ndr] = await this.database.db
      .select({ ndrId: ndrInbox.ndrId })
      .from(ndrInbox)
      .where(eq(ndrInbox.awb, conversation.awb))
      .limit(1);
    await this.database.db.insert(shipmentTimelineEvents).values({
      id: randomUUID(),
      awb: conversation.awb,
      eventType: "CUSTOMER_REPORTED_NDR_ISSUE",
      metadata: {
        conversationId,
        factId: report.factId,
        reportType: report.reportType,
        reviewStatus: "PENDING",
        ...(ndr ? { ndrId: ndr.ndrId } : {})
      },
      createdAt: new Date()
    });
    return true;
  }

  async getStatus(conversationId: string): Promise<{ awb: string; state: string } | null> {
    const conversation = await this.conversations.get(conversationId);
    return conversation ? { awb: conversation.awb, state: conversation.state } : null;
  }

  runReminders(): Promise<number> {
    return new ReminderWorker(this.reminders, this.conversations).runOnce();
  }

  async reconcileUnknownActions(): Promise<number> {
    const unknownActions = await this.actions.listUnknown();
    let reconciled = 0;
    for (const action of unknownActions) {
      let openedApiKey: string | null = null;
      try {
        const [conversation] = await this.database.db
          .select()
          .from(conversations)
          .where(eq(conversations.awb, action.awb))
          .orderBy(desc(conversations.updatedAt))
          .limit(1);
        if (!conversation) continue;

        openedApiKey = this.box.open(conversation.encryptedTmsKey);
        const client = this.clientFor(openedApiKey, "background");
        const actionService = new DeliveryActionService(this.actions, client);
        const recovery = new AmbiguousActionRecoveryService(this.actions, actionService, client, defaultShipmentEvidenceMatcher);
        const result = await recovery.reconcile(action);
        if (result.status !== "SUCCEEDED") continue;

        reconciled += 1;
        const now = new Date();
        await this.database.db.insert(shipmentTimelineEvents).values({
          id: randomUUID(),
          awb: action.awb,
          eventType: "AMBIGUOUS_ACTION_RECONCILED",
          actionId: action.id,
          metadata: { actionType: action.type, idempotencyKey: action.idempotencyKey },
          createdAt: now
        });

        if (action.type !== "OPT_OUT" && conversation.status === "PENDING_WRITE") {
          await this.database.db
            .update(conversations)
            .set({ status: "RESOLVED", updatedAt: now })
            .where(and(eq(conversations.id, conversation.id), eq(conversations.status, "PENDING_WRITE")));
          const language = normalizeLanguage(conversation.language) ?? "en";
          await this.conversations.addMessage({
            id: randomUUID(),
            conversationId: conversation.id,
            direction: "OUTBOUND",
            text: messageFor(language, "resolved"),
            createdAt: now
          });
        }
      } catch (error) {
        const rawDetail = error instanceof Error ? error.message : "unknown recovery error";
        const detail = (openedApiKey ? rawDetail.replaceAll(openedApiKey, "[REDACTED]") : rawDetail).slice(0, 240);
        console.warn(`[RecoveryWorker] Failed to reconcile action ${action.id} (${action.awb}): ${detail}`);
      }
    }
    return reconciled;
  }

  private clientFor(apiKey: string, defaultPriority: "high" | "background" = "high"): TmsClient {
    return new TmsClient({ baseUrl: this.tmsBaseUrl, apiKey, defaultPriority });
  }

  private orchestrator(client: TmsClient): ConversationOrchestrator {
    return new ConversationOrchestrator(
      this.conversations,
      new DeliveryActionService(this.actions, client),
      client,
      this.intentExtractor,
      () => new Date(),
      async (input) => {
        await this.database.db.insert(shipmentTimelineEvents).values({
          id: randomUUID(),
          awb: input.awb,
          eventType: input.status === "UNKNOWN" ? "OPT_OUT_SYNC_PENDING" : "OPT_OUT_SYNC_FAILED",
          actionId: input.actionId,
          metadata: { conversationId: input.conversationId, status: input.status, error: input.error },
          createdAt: new Date()
        });
      }
    );
  }
}

function normalizeLanguage(value: string | null | undefined): "en" | "hinglish" | "hi" | "ta" | undefined {
  return value === "en" || value === "hinglish" || value === "hi" || value === "ta" ? value : undefined;
}
