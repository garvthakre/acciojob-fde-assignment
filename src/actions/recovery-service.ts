import type { ActionType, DeliveryAction, DeliveryActionPayload } from "../domain/actions.js";
import type { Shipment } from "../tms/types.js";
import { TmsClient } from "../tms/tms-client.js";
import type { ActionRepository } from "./action-repository.js";
import { DeliveryActionService } from "./action-service.js";

type ShipmentEvidenceMatcher = (shipment: Shipment, action: DeliveryAction) => boolean;

const evidencePatterns: Record<ActionType, RegExp> = {
  REATEMPT: /^REATTEMPT_SCHEDULED$/i,
  ADDRESS_UPDATE: /^ADDRESS_UPDATED$/i,
  PREPAID: /^(PAYMENT_LINK_SENT|PREPAID_ENABLED|PAYMENT_MODE_UPDATED)$/i,
  RTO: /^RTO_CONFIRMED$/i,
  OPT_OUT: /^CUSTOMER_OPTED_OUT$/i
};

function parsePayload(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function eventName(event: Record<string, unknown>): string {
  if (typeof event.event === "string") return event.event;
  if (typeof event.type === "string") return event.type;
  if (typeof event.event_type === "string") return event.event_type;
  return "";
}

function eventTimestamp(event: Record<string, unknown>): string | null {
  if (typeof event.at === "string") return event.at;
  if (typeof event.created_at === "string") return event.created_at;
  if (typeof event.timestamp === "string") return event.timestamp;
  return null;
}

/**
 * Matches against the verified live Dellivery TMS sandbox shipment shape
 * (`timeline: [{ at, event, detail }]` plus `next_attempt`, `address`,
 * `payment_mode`, `status`, and `opted_out`). Returns false when uncertain
 * so recovery safely resubmits with the original idempotency key.
 */
export function defaultShipmentEvidenceMatcher(shipment: Shipment, action: DeliveryAction): boolean {
  const payload = parsePayload(action.canonicalPayload);
  const timeline = shipment.timeline ?? [];
  const pattern = evidencePatterns[action.type];

  const timelineMatched = timeline.some((entry) => {
    const echoedKey = typeof entry.idempotency_key === "string"
      ? entry.idempotency_key
      : typeof entry.idempotencyKey === "string"
        ? entry.idempotencyKey
        : null;
    if (echoedKey && echoedKey === action.idempotencyKey) return true;

    if (!pattern.test(eventName(entry))) return false;
    const timestamp = eventTimestamp(entry);
    if (timestamp) {
      const parsed = Date.parse(timestamp);
      if (!Number.isNaN(parsed) && parsed < action.createdAt.valueOf() - 5_000) return false;
    }

    const detail = typeof entry.detail === "string" ? entry.detail : "";
    if (action.type === "REATEMPT") {
      const expectedDate = typeof payload.date === "string" ? payload.date : "";
      const expectedSlot = typeof payload.slot === "string" ? payload.slot : "";
      if (detail && expectedDate && expectedSlot) {
        return detail.includes(expectedDate) && detail.toLowerCase().includes(expectedSlot.toLowerCase());
      }
    }
    if (action.type === "ADDRESS_UPDATE") {
      const expectedPin = typeof payload.pincode === "string" ? payload.pincode : "";
      if (detail && expectedPin) return detail.includes(expectedPin);
    }
    return true;
  });
  if (timelineMatched) return true;

  if (action.type === "OPT_OUT") return shipment.opted_out === true;
  if (action.type === "RTO") return shipment.status === "RTO_CONFIRMED";
  if (action.type === "PREPAID") return shipment.payment_mode === "PREPAID_PENDING" || shipment.payment_mode === "PREPAID";
  if (action.type === "REATEMPT") {
    const nextAttempt = shipment.next_attempt as { date?: unknown; slot?: unknown } | null | undefined;
    return Boolean(
      shipment.status === "REATTEMPT_SCHEDULED"
      && nextAttempt
      && nextAttempt.date === payload.date
      && nextAttempt.slot === payload.slot
    );
  }
  if (action.type === "ADDRESS_UPDATE") {
    const address = shipment.address as { line1?: unknown; pincode?: unknown } | null | undefined;
    return Boolean(address && address.line1 === payload.line1 && address.pincode === payload.pincode);
  }
  return false;
}

/**
 * Resolves the only dangerous failure state: the TMS may have applied a write
 * but dropped its response. Production uses the conservative matcher above;
 * if evidence is absent, recovery resubmits using the exact same idempotency key.
 */
export class AmbiguousActionRecoveryService {
  constructor(
    private readonly repository: ActionRepository,
    private readonly actionService: DeliveryActionService,
    private readonly client: TmsClient,
    private readonly shipmentShowsAction: ShipmentEvidenceMatcher = defaultShipmentEvidenceMatcher
  ) {}

  async reconcile(action: DeliveryAction): Promise<DeliveryAction> {
    if (action.status !== "UNKNOWN") return action;
    const shipment = await this.client.getShipment(action.awb);
    if (this.shipmentShowsAction(shipment, action)) {
      return this.repository.markSucceeded(action.id, { reconciledFromShipment: true, shipment });
    }

    // The original key and exact canonical payload are reused, never replaced.
    await this.repository.markPending(action.id);
    return this.actionService.execute(
      action.awb,
      action.type,
      JSON.parse(action.canonicalPayload) as DeliveryActionPayload
    );
  }
}
