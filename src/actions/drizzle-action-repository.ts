import { and, asc, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../db/schema.js";
import { deliveryActions } from "../db/schema.js";
import type { DeliveryAction } from "../domain/actions.js";
import type { ActionRepository } from "./action-repository.js";

type Database = NodePgDatabase<typeof schema>;
type ActionRow = typeof deliveryActions.$inferSelect;

function toDomain(row: ActionRow): DeliveryAction {
  return {
    id: row.id,
    awb: row.awb,
    type: row.type as DeliveryAction["type"],
    canonicalPayload: row.canonicalPayload,
    idempotencyKey: row.idempotencyKey,
    status: row.status as DeliveryAction["status"],
    attempts: row.attempts,
    tmsResponse: row.tmsResponse,
    lastError: row.lastError,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt
  };
}

/** PostgreSQL-backed action ledger. The unique key is the final defence against duplicate actions. */
export class DrizzleActionRepository implements ActionRepository {
  constructor(private readonly db: Database) {}

  async createOrGet(action: DeliveryAction): Promise<{ action: DeliveryAction; created: boolean }> {
    const inserted = await this.db
      .insert(deliveryActions)
      .values({
        id: action.id,
        awb: action.awb,
        type: action.type,
        canonicalPayload: action.canonicalPayload,
        idempotencyKey: action.idempotencyKey,
        status: action.status,
        attempts: action.attempts,
        tmsResponse: action.tmsResponse,
        lastError: action.lastError,
        createdAt: action.createdAt,
        updatedAt: action.updatedAt
      })
      .onConflictDoNothing({ target: deliveryActions.idempotencyKey })
      .returning();

    if (inserted[0]) return { action: toDomain(inserted[0]), created: true };

    const existing = await this.db
      .select()
      .from(deliveryActions)
      .where(eq(deliveryActions.idempotencyKey, action.idempotencyKey))
      .limit(1);
    if (!existing[0]) throw new Error("Action insert conflicted but the existing action could not be read");
    return { action: toDomain(existing[0]), created: false };
  }

  async listUnknown(): Promise<DeliveryAction[]> {
    const rows = await this.db
      .select()
      .from(deliveryActions)
      .where(eq(deliveryActions.status, "UNKNOWN"))
      .orderBy(asc(deliveryActions.updatedAt))
      .limit(25);
    return rows.map(toDomain);
  }

  async incrementAttempts(id: string): Promise<DeliveryAction> {
    const existing = await this.requireAction(id);
    return this.update(id, { attempts: existing.attempts + 1 });
  }

  markSucceeded(id: string, response: unknown): Promise<DeliveryAction> {
    return this.update(id, { status: "SUCCEEDED", tmsResponse: response, lastError: null });
  }

  markUnknown(id: string, error: string): Promise<DeliveryAction> {
    return this.update(id, { status: "UNKNOWN", lastError: error });
  }

  markFailed(id: string, error: string): Promise<DeliveryAction> {
    return this.update(id, { status: "FAILED", lastError: error });
  }

  markPending(id: string): Promise<DeliveryAction> {
    return this.update(id, { status: "PENDING", lastError: null });
  }

  private async requireAction(id: string): Promise<DeliveryAction> {
    const result = await this.db.select().from(deliveryActions).where(eq(deliveryActions.id, id)).limit(1);
    if (!result[0]) throw new Error(`Action ${id} does not exist`);
    return toDomain(result[0]);
  }

  private async update(id: string, patch: Partial<Pick<DeliveryAction, "status" | "attempts" | "tmsResponse" | "lastError">>): Promise<DeliveryAction> {
    const updated = await this.db
      .update(deliveryActions)
      .set({ ...patch, updatedAt: new Date() })
      .where(and(eq(deliveryActions.id, id)))
      .returning();
    if (!updated[0]) throw new Error(`Action ${id} does not exist`);
    return toDomain(updated[0]);
  }
}
