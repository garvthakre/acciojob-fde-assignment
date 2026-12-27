import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../db/schema.js";
import { ndrInbox, shipmentTimelineEvents } from "../db/schema.js";
import { drawPilotCohort, type NdrInboxRecord } from "./types.js";

type Database = NodePgDatabase<typeof schema>;

export class NdrInboxRepository {
  constructor(
    private readonly db: Database,
    private readonly cohortPicker: () => "CONTROL" | "TREATMENT" = drawPilotCohort
  ) {}

  async upsert(record: NdrInboxRecord, source: "WEBHOOK" | "POLL"): Promise<void> {
    await this.db.transaction(async (transaction) => {
      await transaction.insert(ndrInbox).values({
        id: crypto.randomUUID(), awb: record.awb, ndrId: record.ndrId, brand: record.brand,
        reasonCode: record.reasonCode, attemptedAt: record.attemptedAt, source, cohort: this.cohortPicker()
      }).onConflictDoUpdate({
        target: ndrInbox.awb,
        set: { ndrId: record.ndrId, brand: record.brand, reasonCode: record.reasonCode, attemptedAt: record.attemptedAt, source, updatedAt: new Date() }
      });
      await transaction.insert(shipmentTimelineEvents).values({
        id: crypto.randomUUID(), awb: record.awb, eventType: source === "WEBHOOK" ? "NDR_WEBHOOK_RECEIVED" : "NDR_POLL_RECONCILED",
        metadata: { ndrId: record.ndrId, reasonCode: record.reasonCode, brand: record.brand }
      });
    });
  }

  async exists(awb: string): Promise<boolean> {
    return (await this.db.select({ awb: ndrInbox.awb }).from(ndrInbox).where(eq(ndrInbox.awb, awb)).limit(1)).length > 0;
  }
}
