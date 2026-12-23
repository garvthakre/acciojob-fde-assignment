import { desc, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../db/schema.js";
import { telegramChatLinks } from "../db/schema.js";

type Database = NodePgDatabase<typeof schema>;

export type TelegramChatLink = {
  chatId: string;
  conversationId: string;
  awb: string;
  updatedAt: Date;
};

export interface TelegramLinkRepository {
  getByChatId(chatId: string): Promise<TelegramChatLink | null>;
  getByConversationId(conversationId: string): Promise<TelegramChatLink | null>;
  upsert(link: { chatId: string; conversationId: string; awb: string }): Promise<void>;
  deleteByChatId(chatId: string): Promise<void>;
}

export class DrizzleTelegramLinkRepository implements TelegramLinkRepository {
  constructor(private readonly db: Database) {}

  async getByChatId(chatId: string): Promise<TelegramChatLink | null> {
    const [row] = await this.db
      .select()
      .from(telegramChatLinks)
      .where(eq(telegramChatLinks.chatId, chatId))
      .limit(1);
    return row ?? null;
  }

  async getByConversationId(conversationId: string): Promise<TelegramChatLink | null> {
    const [row] = await this.db
      .select()
      .from(telegramChatLinks)
      .where(eq(telegramChatLinks.conversationId, conversationId))
      .orderBy(desc(telegramChatLinks.updatedAt))
      .limit(1);
    return row ?? null;
  }

  async upsert(link: { chatId: string; conversationId: string; awb: string }): Promise<void> {
    const now = new Date();
    await this.db
      .insert(telegramChatLinks)
      .values({ chatId: link.chatId, conversationId: link.conversationId, awb: link.awb, updatedAt: now })
      .onConflictDoUpdate({
        target: telegramChatLinks.chatId,
        set: { conversationId: link.conversationId, awb: link.awb, updatedAt: now }
      });
  }

  async deleteByChatId(chatId: string): Promise<void> {
    await this.db.delete(telegramChatLinks).where(eq(telegramChatLinks.chatId, chatId));
  }
}

export class InMemoryTelegramLinkRepository implements TelegramLinkRepository {
  private readonly byChat = new Map<string, TelegramChatLink>();

  async getByChatId(chatId: string): Promise<TelegramChatLink | null> {
    const existing = this.byChat.get(chatId);
    return existing ? { ...existing } : null;
  }

  async getByConversationId(conversationId: string): Promise<TelegramChatLink | null> {
    const matches = [...this.byChat.values()]
      .filter((row) => row.conversationId === conversationId)
      .sort((a, b) => b.updatedAt.valueOf() - a.updatedAt.valueOf());
    return matches[0] ? { ...matches[0] } : null;
  }

  async upsert(link: { chatId: string; conversationId: string; awb: string }): Promise<void> {
    this.byChat.set(link.chatId, { ...link, updatedAt: new Date() });
  }

  async deleteByChatId(chatId: string): Promise<void> {
    this.byChat.delete(chatId);
  }
}
