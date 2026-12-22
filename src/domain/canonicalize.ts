import { createHash } from "node:crypto";
import type { ActionType, DeliveryActionPayload } from "./actions.js";

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, sortValue(item)])
    );
  }
  return value;
}

export function canonicalizePayload(payload: DeliveryActionPayload): string {
  return JSON.stringify(sortValue(payload));
}

export function createIdempotencyKey(awb: string, type: ActionType, canonicalPayload: string): string {
  return createHash("sha256")
    .update(`v1:${awb}:${type}:${canonicalPayload}`)
    .digest("hex");
}
