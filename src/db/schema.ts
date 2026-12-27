import { index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid, varchar, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const conversations = pgTable("conversations", {
  id: uuid("id").primaryKey(),
  awb: varchar("awb", { length: 64 }).notNull(),
  brand: varchar("brand", { length: 128 }).notNull().default("your brand"),
  productName: varchar("product_name", { length: 256 }),
  attemptedAt: timestamp("attempted_at", { withTimezone: true }),
  reason: varchar("reason", { length: 64 }).notNull(),
  status: varchar("status", { length: 32 }).notNull().default("OPEN"),
  language: varchar("language", { length: 16 }),
  customerCity: varchar("customer_city", { length: 128 }).notNull().default(""),
  pendingOutcome: jsonb("pending_outcome"),
  reattemptDraft: jsonb("reattempt_draft"),
  addressDraft: jsonb("address_draft"),
  optedOutAt: timestamp("opted_out_at", { withTimezone: true }),
  owner: varchar("owner", { length: 32 }).notNull().default("AUTOMATION"),
  encryptedTmsKey: text("encrypted_tms_key").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [index("conversations_awb_idx").on(table.awb)]);

export const messages = pgTable("messages", {
  id: uuid("id").primaryKey(),
  conversationId: uuid("conversation_id").notNull(),
  direction: varchar("direction", { length: 16 }).notNull(),
  text: text("text").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [index("messages_conversation_created_idx").on(table.conversationId, table.createdAt)]);

export const reminders = pgTable("reminders", {
  id: uuid("id").primaryKey(),
  conversationId: uuid("conversation_id").notNull(),
  dueAt: timestamp("due_at", { withTimezone: true }).notNull(),
  status: varchar("status", { length: 16 }).notNull().default("PENDING"),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [uniqueIndex("reminders_conversation_idx").on(table.conversationId), index("reminders_due_idx").on(table.status, table.dueAt)]);

export const deliveryActions = pgTable(
  "delivery_actions",
  {
    id: uuid("id").primaryKey(),
    awb: varchar("awb", { length: 64 }).notNull(),
    type: varchar("type", { length: 32 }).notNull(),
    canonicalPayload: text("canonical_payload").notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 64 }).notNull(),
    status: varchar("status", { length: 16 }).notNull(),
    attempts: integer("attempts").notNull().default(0),
    tmsResponse: jsonb("tms_response"),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
  },
  (table) => [uniqueIndex("delivery_actions_idempotency_key_idx").on(table.idempotencyKey)]
);

export const shipmentTimelineEvents = pgTable("shipment_timeline_events", {
  id: uuid("id").primaryKey(),
  awb: varchar("awb", { length: 64 }).notNull(),
  eventType: varchar("event_type", { length: 64 }).notNull(),
  actionId: uuid("action_id"),
  metadata: jsonb("metadata").notNull().default({}),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow()
});

/** A PII-minimized inbox for NDR webhook and poll reconciliation. */
export const ndrInbox = pgTable("ndr_inbox", {
  id: uuid("id").primaryKey(),
  awb: varchar("awb", { length: 64 }).notNull(),
  ndrId: varchar("ndr_id", { length: 64 }).notNull(),
  brand: varchar("brand", { length: 128 }).notNull(),
  reasonCode: varchar("reason_code", { length: 64 }).notNull(),
  attemptedAt: timestamp("attempted_at", { withTimezone: true }).notNull(),
  source: varchar("source", { length: 16 }).notNull(),
  cohort: varchar("cohort", { length: 16 }).notNull().default("HISTORICAL"),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [
  uniqueIndex("ndr_inbox_awb_idx").on(table.awb),
  index("ndr_inbox_received_idx").on(table.receivedAt),
  check("ndr_inbox_cohort_check", sql`${table.cohort} in ('CONTROL', 'TREATMENT', 'HISTORICAL')`)
]);

export const shipmentOutcomes = pgTable("shipment_outcomes", {
  id: uuid("id").primaryKey(),
  sourceEventId: varchar("source_event_id", { length: 128 }).notNull(),
  awb: varchar("awb", { length: 64 }).notNull(),
  ndrId: varchar("ndr_id", { length: 64 }).notNull(),
  cohort: varchar("cohort", { length: 16 }).notNull(),
  outcome: varchar("outcome", { length: 16 }).notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [
  uniqueIndex("shipment_outcomes_source_event_idx").on(table.sourceEventId),
  index("shipment_outcomes_ndr_idx").on(table.awb, table.ndrId, table.occurredAt),
  check("shipment_outcomes_cohort_check", sql`${table.cohort} in ('CONTROL', 'TREATMENT', 'HISTORICAL')`),
  check("shipment_outcomes_outcome_check", sql`${table.outcome} in ('DELIVERED', 'RTO')`)
]);

/** Maps Telegram private chats to durable conversations (no TMS keys stored here). */
export const telegramChatLinks = pgTable("telegram_chat_links", {
  chatId: varchar("chat_id", { length: 64 }).primaryKey(),
  conversationId: uuid("conversation_id").notNull(),
  awb: varchar("awb", { length: 64 }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [index("telegram_chat_links_conversation_idx").on(table.conversationId)]);

/** Stores a keyed hash for the one configured Twilio demo recipient, not the phone number itself. */
export const twilioDemoLinks = pgTable("twilio_demo_links", {
  recipientKey: varchar("recipient_key", { length: 64 }).primaryKey(),
  conversationId: uuid("conversation_id").notNull(),
  awb: varchar("awb", { length: 64 }).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow()
}, (table) => [index("twilio_demo_links_conversation_idx").on(table.conversationId)]);
