import { and, asc, desc, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../db/schema.js";
import { conversations, deliveryActions, messages, ndrInbox, shipmentOutcomes, shipmentTimelineEvents } from "../db/schema.js";
import { calculateOpsMetrics } from "./metrics.js";
import { ReminderRepository } from "../reminders/reminder-repository.js";
import type { MetricCohort } from "./metrics.js";
import { recommendNextBestAction } from "./next-best-action.js";

type Database = NodePgDatabase<typeof schema>;
export type CaseFilters = { status?: string; owner?: string; reason?: string; search?: string };
const terminalStates = new Set(["RESOLVED", "OPTED_OUT", "CLOSED_POLITELY"]);
const maxCaseListSize = 200;

export type OpsActionResult<T> =
  | { outcome: "ok"; data: T }
  | { outcome: "not_found" }
  | { outcome: "conflict"; error: string };

export class OpsService {
  constructor(private readonly db: Database) {}

  async listCases(filters: CaseFilters) {
    const [conversationRows, inboxRows] = await Promise.all([
      this.db
        .select({
          id: conversations.id,
          awb: conversations.awb,
          brand: conversations.brand,
          reason: conversations.reason,
          status: conversations.status,
          owner: conversations.owner,
          language: conversations.language,
          updatedAt: conversations.updatedAt,
          createdAt: conversations.createdAt
        })
        .from(conversations)
        .orderBy(desc(conversations.updatedAt)),
      this.db
        .select({
          awb: ndrInbox.awb,
          brand: ndrInbox.brand,
          reasonCode: ndrInbox.reasonCode,
          cohort: ndrInbox.cohort,
          updatedAt: ndrInbox.updatedAt,
          receivedAt: ndrInbox.receivedAt
        })
        .from(ndrInbox)
        .orderBy(desc(ndrInbox.receivedAt))
    ]);
    const needle = filters.search?.trim().toLowerCase() ?? "";
    const matchesSearch = (awb: string, brand: string | null) =>
      !needle || awb.toLowerCase().includes(needle) || (brand ?? "").toLowerCase().includes(needle);
    const inboxByAwb = new Map(inboxRows.map((row) => [row.awb, row]));
    const startedAwbs = new Set(conversationRows.map((row) => row.awb));
    const activeConversations = conversationRows.filter((row) =>
      (!filters.status || row.status === filters.status)
      && (!filters.owner || row.owner === filters.owner)
      && (!filters.reason || row.reason === filters.reason)
      && matchesSearch(row.awb, row.brand)
    ).map((row) => {
      const cohort = inboxByAwb.get(row.awb)?.cohort;
      return {
        type: "CONVERSATION" as const, id: row.id, awb: row.awb, brand: row.brand, reason: row.reason, status: row.status, owner: row.owner,
        language: row.language ?? "en", updatedAt: row.updatedAt, createdAt: row.createdAt, cohort,
        recommendation: recommendNextBestAction({ reason: row.reason, status: row.status, owner: row.owner, cohort })
      };
    });
    const waitingInbox = inboxRows.filter((row) =>
      !startedAwbs.has(row.awb)
      && (!filters.status || filters.status === "UNCONTACTED")
      && (!filters.owner || filters.owner === "AUTOMATION")
      && (!filters.reason || row.reasonCode === filters.reason)
      && matchesSearch(row.awb, row.brand)
    ).map((row) => ({
      type: "INBOX" as const, id: null, awb: row.awb, brand: row.brand, reason: row.reasonCode, status: "UNCONTACTED", owner: "AUTOMATION",
      language: null, updatedAt: row.updatedAt, createdAt: row.receivedAt, cohort: row.cohort,
      recommendation: recommendNextBestAction({ reason: row.reasonCode, status: "UNCONTACTED", owner: "AUTOMATION", cohort: row.cohort })
    }));
    return [...activeConversations, ...waitingInbox]
      .sort((left, right) => right.updatedAt.valueOf() - left.updatedAt.valueOf())
      .slice(0, maxCaseListSize);
  }

  async findConversationIdByAwb(awb: string): Promise<string | null> {
    const [existing] = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.awb, awb))
      .orderBy(desc(conversations.updatedAt))
      .limit(1);
    return existing?.id ?? null;
  }

  async getInboxCohort(awb: string): Promise<MetricCohort | null> {
    const [row] = await this.db.select({ cohort: ndrInbox.cohort })
      .from(ndrInbox).where(eq(ndrInbox.awb, awb)).limit(1);
    if (!row) return null;
    if (row.cohort === "CONTROL" || row.cohort === "TREATMENT" || row.cohort === "HISTORICAL") return row.cohort;
    throw new Error("NDR inbox contains an unsupported pilot cohort");
  }

  async markEvidenceReportReviewed(conversationId: string, reportId: string): Promise<boolean> {
    const [conversation] = await this.db.select({ awb: conversations.awb })
      .from(conversations).where(eq(conversations.id, conversationId)).limit(1);
    if (!conversation) return false;
    const [report] = await this.db.select({
      id: shipmentTimelineEvents.id,
      metadata: shipmentTimelineEvents.metadata
    }).from(shipmentTimelineEvents).where(and(
      eq(shipmentTimelineEvents.id, reportId),
      eq(shipmentTimelineEvents.awb, conversation.awb),
      eq(shipmentTimelineEvents.eventType, "CUSTOMER_REPORTED_NDR_ISSUE")
    )).limit(1);
    if (!report) return false;
    const metadata = requireObjectMetadata(report.metadata);
    if (metadata.reviewStatus === "REVIEWED") return true;
    await this.db.update(shipmentTimelineEvents).set({
      metadata: { ...metadata, reviewStatus: "REVIEWED", reviewedAt: new Date().toISOString() }
    }).where(eq(shipmentTimelineEvents.id, reportId));
    return true;
  }

  async getCase(conversationId: string) {
    const [conversation] = await this.db
      .select({
        id: conversations.id,
        awb: conversations.awb,
        brand: conversations.brand,
        productName: conversations.productName,
        attemptedAt: conversations.attemptedAt,
        reason: conversations.reason,
        status: conversations.status,
        language: conversations.language,
        customerCity: conversations.customerCity,
        owner: conversations.owner,
        optedOutAt: conversations.optedOutAt,
        createdAt: conversations.createdAt,
        updatedAt: conversations.updatedAt
      })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    if (!conversation) return null;
    const [caseMessages, actions, timeline] = await Promise.all([
      this.db
        .select({
          id: messages.id,
          conversationId: messages.conversationId,
          direction: messages.direction,
          text: messages.text,
          createdAt: messages.createdAt
        })
        .from(messages)
        .where(eq(messages.conversationId, conversationId))
        .orderBy(asc(messages.createdAt)),
      this.db
        .select({
          id: deliveryActions.id,
          awb: deliveryActions.awb,
          type: deliveryActions.type,
          idempotencyKey: deliveryActions.idempotencyKey,
          status: deliveryActions.status,
          attempts: deliveryActions.attempts,
          lastError: deliveryActions.lastError,
          createdAt: deliveryActions.createdAt,
          updatedAt: deliveryActions.updatedAt
        })
        .from(deliveryActions)
        .where(eq(deliveryActions.awb, conversation.awb))
        .orderBy(desc(deliveryActions.createdAt)),
      this.db
        .select({
          id: shipmentTimelineEvents.id,
          awb: shipmentTimelineEvents.awb,
          eventType: shipmentTimelineEvents.eventType,
          actionId: shipmentTimelineEvents.actionId,
          metadata: shipmentTimelineEvents.metadata,
          createdAt: shipmentTimelineEvents.createdAt
        })
        .from(shipmentTimelineEvents)
        .where(eq(shipmentTimelineEvents.awb, conversation.awb))
        .orderBy(desc(shipmentTimelineEvents.createdAt))
    ]);
    return { conversation, messages: caseMessages, actions, timeline };
  }

  async takeOver(conversationId: string): Promise<OpsActionResult<NonNullable<Awaited<ReturnType<OpsService["getCase"]>>>>> {
    const [current] = await this.db
      .select({ id: conversations.id, awb: conversations.awb, status: conversations.status })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    if (!current) return { outcome: "not_found" };
    if (terminalStates.has(current.status)) {
      return { outcome: "conflict", error: `Cannot take over a ${current.status} conversation` };
    }
    const now = new Date();
    await this.db.transaction(async (transaction) => {
      await transaction.update(conversations).set({ owner: "HUMAN", status: "HUMAN_OWNED", updatedAt: now }).where(eq(conversations.id, conversationId));
      await transaction.insert(shipmentTimelineEvents).values({
        id: crypto.randomUUID(), awb: current.awb, eventType: "HUMAN_TAKEOVER", metadata: { conversationId }, createdAt: now
      });
    });
    await new ReminderRepository(this.db).cancel(conversationId);
    const updated = await this.getCase(conversationId);
    return updated ? { outcome: "ok", data: updated } : { outcome: "not_found" };
  }

  async sendAgentMessage(conversationId: string, text: string): Promise<OpsActionResult<NonNullable<Awaited<ReturnType<OpsService["getCase"]>>>>> {
    const [current] = await this.db
      .select({ id: conversations.id, awb: conversations.awb, status: conversations.status, owner: conversations.owner })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    if (!current) return { outcome: "not_found" };
    if (current.status === "OPTED_OUT") {
      return { outcome: "conflict", error: "Cannot message a customer who opted out" };
    }
    if (current.owner !== "HUMAN" || current.status !== "HUMAN_OWNED") {
      return { outcome: "conflict", error: "Take over this conversation before sending a human reply" };
    }
    const now = new Date();
    const messageId = crypto.randomUUID();
    await this.db.transaction(async (transaction) => {
      await transaction.insert(messages).values({
        id: messageId,
        conversationId,
        direction: "OUTBOUND",
        text,
        createdAt: now
      });
      await transaction.update(conversations).set({ updatedAt: now }).where(eq(conversations.id, conversationId));
      await transaction.insert(shipmentTimelineEvents).values({
        id: crypto.randomUUID(),
        awb: current.awb,
        eventType: "HUMAN_REPLY_SENT",
        metadata: { conversationId, messageId },
        createdAt: now
      });
    });
    await new ReminderRepository(this.db).cancel(conversationId);
    const updated = await this.getCase(conversationId);
    return updated ? { outcome: "ok", data: updated } : { outcome: "not_found" };
  }

  async resolveCase(
    conversationId: string,
    resolution: "RESOLVED" | "CLOSED_POLITELY"
  ): Promise<OpsActionResult<NonNullable<Awaited<ReturnType<OpsService["getCase"]>>>>> {
    const [current] = await this.db
      .select({ id: conversations.id, awb: conversations.awb, status: conversations.status })
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);
    if (!current) return { outcome: "not_found" };
    if (current.status === "OPTED_OUT") {
      return { outcome: "conflict", error: "Cannot change status of an opted-out conversation" };
    }
    if (current.status === resolution) {
      const existing = await this.getCase(conversationId);
      return existing ? { outcome: "ok", data: existing } : { outcome: "not_found" };
    }
    const now = new Date();
    await this.db.transaction(async (transaction) => {
      await transaction.update(conversations).set({ owner: "HUMAN", status: resolution, updatedAt: now }).where(eq(conversations.id, conversationId));
      await transaction.insert(shipmentTimelineEvents).values({
        id: crypto.randomUUID(),
        awb: current.awb,
        eventType: resolution === "RESOLVED" ? "CASE_RESOLVED_BY_HUMAN" : "CASE_CLOSED_BY_HUMAN",
        metadata: { conversationId, previousStatus: current.status },
        createdAt: now
      });
    });
    await new ReminderRepository(this.db).cancel(conversationId);
    const updated = await this.getCase(conversationId);
    return updated ? { outcome: "ok", data: updated } : { outcome: "not_found" };
  }

  async metrics() {
    const [conversationRows, actionRows, inboxRows, outcomeRows] = await Promise.all([
      this.db.select({ awb: conversations.awb, status: conversations.status, createdAt: conversations.createdAt, updatedAt: conversations.updatedAt, owner: conversations.owner }).from(conversations),
      this.db.select({ awb: deliveryActions.awb, type: deliveryActions.type, status: deliveryActions.status }).from(deliveryActions),
      this.db.select({ awb: ndrInbox.awb, ndrId: ndrInbox.ndrId, cohort: ndrInbox.cohort }).from(ndrInbox),
      this.db.select({
        awb: shipmentOutcomes.awb,
        ndrId: shipmentOutcomes.ndrId,
        cohort: shipmentOutcomes.cohort,
        outcome: shipmentOutcomes.outcome,
        occurredAt: shipmentOutcomes.occurredAt
      }).from(shipmentOutcomes)
    ]);
    const contactedAwbs = new Set(conversationRows.map((row) => row.awb));
    const uncontactedInboxCount = inboxRows.filter((row) => !contactedAwbs.has(row.awb)).length;
    const cohort = (value: string): MetricCohort => {
      if (value === "CONTROL" || value === "TREATMENT" || value === "HISTORICAL") return value;
      throw new Error("Database contains an unsupported pilot cohort");
    };
    const outcomes = outcomeRows.map((row) => {
      if (row.outcome !== "DELIVERED" && row.outcome !== "RTO") {
        throw new Error("Database contains an unsupported shipment outcome");
      }
      const outcome: "DELIVERED" | "RTO" = row.outcome;
      return {
        awb: row.awb,
        ndrId: row.ndrId,
        cohort: cohort(row.cohort),
        outcome,
        occurredAt: row.occurredAt
      };
    });
    const assignments = inboxRows.map((row) => ({ ...row, cohort: cohort(row.cohort) }));
    return calculateOpsMetrics(conversationRows, actionRows, uncontactedInboxCount, assignments, outcomes);
  }
}

function requireObjectMetadata(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Shipment timeline event has invalid metadata");
  }
  return value as Record<string, unknown>;
}
