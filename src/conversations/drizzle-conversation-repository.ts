import { asc, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { conversations, messages } from "../db/schema.js";
import type * as schema from "../db/schema.js";
import type { Conversation, Message } from "./types.js";
import type { ConversationRepository } from "./repository.js";

type Database = NodePgDatabase<typeof schema>;
type ConversationRow = typeof conversations.$inferSelect;
type MessageRow = typeof messages.$inferSelect;

function toConversation(row: ConversationRow): Conversation {
  return {
    id: row.id,
    awb: row.awb,
    brand: row.brand,
    productName: row.productName,
    attemptedAt: row.attemptedAt,
    reason: row.reason as Conversation["reason"],
    state: row.status as Conversation["state"],
    language: (row.language ?? "en") as Conversation["language"],
    customerCity: row.customerCity,
    pendingOutcome: row.pendingOutcome as Conversation["pendingOutcome"],
    reattemptDraft: row.reattemptDraft as Conversation["reattemptDraft"],
    addressDraft: row.addressDraft as Conversation["addressDraft"],
    encryptedTmsKey: row.encryptedTmsKey,
    optedOutAt: row.optedOutAt,
    owner: row.owner as Conversation["owner"],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

function toMessage(row: MessageRow): Message {
  return { id: row.id, conversationId: row.conversationId, direction: row.direction as Message["direction"], text: row.text, createdAt: row.createdAt };
}

export class DrizzleConversationRepository implements ConversationRepository {
  constructor(private readonly db: Database) {}

  async create(conversation: Conversation, firstMessage: Message): Promise<void> {
    await this.db.transaction(async (transaction) => {
      await transaction.insert(conversations).values({
        id: conversation.id, awb: conversation.awb, brand: conversation.brand, productName: conversation.productName, attemptedAt: conversation.attemptedAt, reason: conversation.reason, status: conversation.state,
        language: conversation.language, customerCity: conversation.customerCity, pendingOutcome: conversation.pendingOutcome, reattemptDraft: conversation.reattemptDraft, addressDraft: conversation.addressDraft,
        encryptedTmsKey: conversation.encryptedTmsKey, optedOutAt: conversation.optedOutAt, owner: conversation.owner,
        createdAt: conversation.createdAt, updatedAt: conversation.updatedAt
      });
      await transaction.insert(messages).values({
        id: firstMessage.id, conversationId: firstMessage.conversationId, direction: firstMessage.direction,
        text: firstMessage.text, createdAt: firstMessage.createdAt
      });
    });
  }

  async get(id: string): Promise<Conversation | null> {
    const result = await this.db.select().from(conversations).where(eq(conversations.id, id)).limit(1);
    return result[0] ? toConversation(result[0]) : null;
  }

  async save(conversation: Conversation): Promise<void> {
    await this.db.update(conversations).set({
      status: conversation.state, language: conversation.language, customerCity: conversation.customerCity,
      pendingOutcome: conversation.pendingOutcome, reattemptDraft: conversation.reattemptDraft, addressDraft: conversation.addressDraft, optedOutAt: conversation.optedOutAt,
      owner: conversation.owner, updatedAt: conversation.updatedAt
    }).where(eq(conversations.id, conversation.id));
  }

  async addMessage(message: Message): Promise<void> {
    await this.db.insert(messages).values({
      id: message.id, conversationId: message.conversationId, direction: message.direction, text: message.text, createdAt: message.createdAt
    });
  }

  async listMessages(conversationId: string): Promise<Message[]> {
    const result = await this.db.select().from(messages).where(eq(messages.conversationId, conversationId)).orderBy(asc(messages.createdAt));
    return result.map(toMessage);
  }
}
