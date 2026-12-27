import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "../db/schema.js";
import { ndrInbox, shipmentOutcomes } from "../db/schema.js";
import type { ShipmentOutcomeEvent } from "./types.js";

type Database = NodePgDatabase<typeof schema>;

export class OutcomeNdrNotFoundError extends Error {
  constructor() {
    super("Outcome does not match a known NDR");
    this.name = "OutcomeNdrNotFoundError";
  }
}

export class OutcomeEventConflictError extends Error {
  constructor() {
    super("Outcome event ID was already used for a different outcome");
    this.name = "OutcomeEventConflictError";
  }
}

export class OutcomeRepository {
  constructor(private readonly db: Database) {}

  async record(event: ShipmentOutcomeEvent): Promise<"recorded" | "duplicate"> {
    const [ndr] = await this.db.select({
      awb: ndrInbox.awb,
      ndrId: ndrInbox.ndrId,
      cohort: ndrInbox.cohort
    }).from(ndrInbox).where(and(
      eq(ndrInbox.awb, event.awb),
      eq(ndrInbox.ndrId, event.ndr_id)
    )).limit(1);
    if (!ndr) throw new OutcomeNdrNotFoundError();

    const occurredAt = new Date(event.occurred_at);
    const [inserted] = await this.db.insert(shipmentOutcomes).values({
      id: randomUUID(),
      sourceEventId: event.source_event_id,
      awb: event.awb,
      ndrId: event.ndr_id,
      cohort: ndr.cohort,
      outcome: event.outcome,
      occurredAt
    }).onConflictDoNothing({ target: shipmentOutcomes.sourceEventId }).returning({
      sourceEventId: shipmentOutcomes.sourceEventId
    });
    if (inserted) return "recorded";

    const [existing] = await this.db.select({
      awb: shipmentOutcomes.awb,
      ndrId: shipmentOutcomes.ndrId,
      outcome: shipmentOutcomes.outcome,
      occurredAt: shipmentOutcomes.occurredAt
    }).from(shipmentOutcomes).where(eq(shipmentOutcomes.sourceEventId, event.source_event_id)).limit(1);
    if (
      !existing ||
      existing.awb !== event.awb ||
      existing.ndrId !== event.ndr_id ||
      existing.outcome !== event.outcome ||
      existing.occurredAt.valueOf() !== occurredAt.valueOf()
    ) {
      throw new OutcomeEventConflictError();
    }
    return "duplicate";
  }
}
