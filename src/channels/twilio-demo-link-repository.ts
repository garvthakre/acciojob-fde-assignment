import { desc, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../db/schema.js";
import { twilioDemoLinks } from "../db/schema.js";

type Database = NodePgDatabase<typeof schema>;

export type TwilioDemoLink = {
  recipientKey: string;
  conversationId: string;
  awb: string;
  updatedAt: Date;
};

export interface TwilioDemoLinkRepository {
  getByRecipientKey(recipientKey: string): Promise<TwilioDemoLink | null>;
  getByConversationId(conversationId: string): Promise<TwilioDemoLink | null>;
  upsert(link: { recipientKey: string; conversationId: string; awb: string }): Promise<void>;
  deleteByRecipientKey(recipientKey: string): Promise<void>;
}

export class DrizzleTwilioDemoLinkRepository implements TwilioDemoLinkRepository {
  constructor(private readonly db: Database) {}

  async getByRecipientKey(recipientKey: string): Promise<TwilioDemoLink | null> {
    const [row] = await this.db.select().from(twilioDemoLinks)
      .where(eq(twilioDemoLinks.recipientKey, recipientKey)).limit(1);
    return row ?? null;
  }

  async getByConversationId(conversationId: string): Promise<TwilioDemoLink | null> {
    const [row] = await this.db.select().from(twilioDemoLinks)
      .where(eq(twilioDemoLinks.conversationId, conversationId))
      .orderBy(desc(twilioDemoLinks.updatedAt)).limit(1);
    return row ?? null;
  }

  async upsert(link: { recipientKey: string; conversationId: string; awb: string }): Promise<void> {
    const now = new Date();
    await this.db.insert(twilioDemoLinks)
      .values({ ...link, updatedAt: now })
      .onConflictDoUpdate({
        target: twilioDemoLinks.recipientKey,
        set: { conversationId: link.conversationId, awb: link.awb, updatedAt: now }
      });
  }

  async deleteByRecipientKey(recipientKey: string): Promise<void> {
    await this.db.delete(twilioDemoLinks).where(eq(twilioDemoLinks.recipientKey, recipientKey));
  }
}

export class InMemoryTwilioDemoLinkRepository implements TwilioDemoLinkRepository {
  private readonly byRecipientKey = new Map<string, TwilioDemoLink>();

  async getByRecipientKey(recipientKey: string): Promise<TwilioDemoLink | null> {
    const link = this.byRecipientKey.get(recipientKey);
    return link ? { ...link } : null;
  }

  async getByConversationId(conversationId: string): Promise<TwilioDemoLink | null> {
    const matches = [...this.byRecipientKey.values()]
      .filter((link) => link.conversationId === conversationId)
      .sort((left, right) => right.updatedAt.valueOf() - left.updatedAt.valueOf());
    return matches[0] ? { ...matches[0] } : null;
  }

  async upsert(link: { recipientKey: string; conversationId: string; awb: string }): Promise<void> {
    this.byRecipientKey.set(link.recipientKey, { ...link, updatedAt: new Date() });
  }

  async deleteByRecipientKey(recipientKey: string): Promise<void> {
    this.byRecipientKey.delete(recipientKey);
  }
}
