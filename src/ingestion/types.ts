import type { NdrEvent } from "../tms/types.js";
import { randomInt } from "node:crypto";

export type NdrInboxRecord = {
  awb: string;
  ndrId: string;
  brand: string;
  reasonCode: string;
  attemptedAt: Date;
};

export type PilotCohort = "CONTROL" | "TREATMENT" | "HISTORICAL";

export function choosePilotCohort(bucket: number): Exclude<PilotCohort, "HISTORICAL"> {
  if (!Number.isInteger(bucket) || bucket < 0 || bucket > 99) {
    throw new Error("Pilot cohort bucket must be an integer from 0 to 99");
  }
  return bucket < 10 ? "CONTROL" : "TREATMENT";
}

export function drawPilotCohort(): Exclude<PilotCohort, "HISTORICAL"> {
  return choosePilotCohort(randomInt(100));
}

/** Intentionally drops customer, address, item and courier-detail fields. */
export function toNdrInboxRecord(event: NdrEvent): NdrInboxRecord {
  if (!event.awb || !event.ndr_id || !event.brand || !event.reason_code || !event.attempted_at) {
    throw new Error("NDR event is missing a required non-PII field");
  }
  const attemptedAt = new Date(event.attempted_at);
  if (Number.isNaN(attemptedAt.valueOf())) throw new Error("NDR attempted_at is invalid");
  return { awb: event.awb, ndrId: event.ndr_id, brand: event.brand, reasonCode: event.reason_code, attemptedAt };
}
