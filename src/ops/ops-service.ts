import { asc, desc, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../db/schema.js";
import { conversations, deliveryActions, messages, ndrInbox, shipmentTimelineEvents } from "../db/schema.js";
import { calculateOpsMetrics } from "./metrics.js";
import { ReminderRepository } from "../reminders/reminder-repository.js";

type Database = NodePgDatabase<typeof schema>;
export type CaseFilters = { status?: string; owner?: string; reason?: string };

export class OpsService {
  constructor(private readonly db: Database) {}

  async listCases(filters: CaseFilters) {
    const [conversationRows, inboxRows] = await Promise.all([
      this.db.select().from(conversations).orderBy(desc(conversations.updatedAt)),
      this.db.select().from(ndrInbox).orderBy(desc(ndrInbox.receivedAt))
    ]);
    const startedAwbs = new Set(conversationRows.map((row) => row.awb));
    const activeConversations = conversationRows.filter((row) =>
      (!filters.status || row.status === filters.status) && (!filters.owner || row.owner === filters.owner) && (!filters.reason || row.reason === filters.reason)
    ).map((row) => ({
      type: "CONVERSATION" as const, id: row.id, awb: row.awb, brand: null, reason: row.reason, status: row.status, owner: row.owner,
      language: row.language ?? "en", updatedAt: row.updatedAt, createdAt: row.createdAt
    }));
    const waitingInbox = inboxRows.filter((row) => !startedAwbs.has(row.awb) && (!filters.reason || row.reasonCode === filters.reason)).map((row) => ({
      type: "INBOX" as const, id: null, awb: row.awb, brand: row.brand, reason: row.reasonCode, status: "UNCONTACTED", owner: "AUTOMATION",
      language: null, updatedAt: row.updatedAt, createdAt: row.receivedAt
    }));
    return [...activeConversations, ...waitingInbox].sort((left, right) => right.updatedAt.valueOf() - left.updatedAt.valueOf());
  }

  async getCase(conversationId: string) {
    const conversation = (await this.db.select().from(conversations).where(eq(conversations.id, conversationId)).limit(1))[0];
    if (!conversation) return null;
    const [caseMessages, actions, timeline] = await Promise.all([
      this.db.select().from(messages).where(eq(messages.conversationId, conversationId)).orderBy(asc(messages.createdAt)),
      this.db.select().from(deliveryActions).where(eq(deliveryActions.awb, conversation.awb)).orderBy(desc(deliveryActions.createdAt)),
      this.db.select().from(shipmentTimelineEvents).where(eq(shipmentTimelineEvents.awb, conversation.awb)).orderBy(desc(shipmentTimelineEvents.createdAt))
    ]);
    return { conversation, messages: caseMessages, actions, timeline };
  }

  async takeOver(conversationId: string) {
    const current = (await this.db.select().from(conversations).where(eq(conversations.id, conversationId)).limit(1))[0];
    if (!current) return null;
    const now = new Date();
    await this.db.transaction(async (transaction) => {
      await transaction.update(conversations).set({ owner: "HUMAN", status: "HUMAN_OWNED", updatedAt: now }).where(eq(conversations.id, conversationId));
      await transaction.insert(shipmentTimelineEvents).values({
        id: crypto.randomUUID(), awb: current.awb, eventType: "HUMAN_TAKEOVER", metadata: { conversationId }, createdAt: now
      });
    });
    await new ReminderRepository(this.db).cancel(conversationId);
    return this.getCase(conversationId);
  }

  async metrics() {
    const [conversationRows, actionRows, inboxRows] = await Promise.all([
      this.db.select({ status: conversations.status, createdAt: conversations.createdAt, updatedAt: conversations.updatedAt, owner: conversations.owner }).from(conversations),
      this.db.select({ type: deliveryActions.type, status: deliveryActions.status }).from(deliveryActions),
      this.db.select({ awb: ndrInbox.awb }).from(ndrInbox)
    ]);
    return calculateOpsMetrics(conversationRows, actionRows, inboxRows.length);
  }
}
