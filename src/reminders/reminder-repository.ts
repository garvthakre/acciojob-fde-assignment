import { and, eq, lte } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../db/schema.js";
import { reminders } from "../db/schema.js";

type Database = NodePgDatabase<typeof schema>;
export type Reminder = { id: string; conversationId: string; dueAt: Date; status: "PENDING" | "SENT" | "CANCELLED" };

export class ReminderRepository {
  constructor(private readonly db: Database) {}

  async schedule(id: string, conversationId: string, dueAt: Date): Promise<void> {
    await this.db.insert(reminders).values({ id, conversationId, dueAt, status: "PENDING" }).onConflictDoNothing({ target: reminders.conversationId });
  }

  async cancel(conversationId: string): Promise<void> {
    await this.db.update(reminders).set({ status: "CANCELLED", cancelledAt: new Date() })
      .where(and(eq(reminders.conversationId, conversationId), eq(reminders.status, "PENDING")));
  }

  async due(now: Date): Promise<Reminder[]> {
    const values = await this.db.select().from(reminders).where(and(eq(reminders.status, "PENDING"), lte(reminders.dueAt, now)));
    return values.map((value) => ({ id: value.id, conversationId: value.conversationId, dueAt: value.dueAt, status: value.status as Reminder["status"] }));
  }

  async markSent(id: string): Promise<void> {
    await this.db.update(reminders).set({ status: "SENT", sentAt: new Date() }).where(eq(reminders.id, id));
  }
}
