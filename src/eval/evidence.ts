import { redactForLlm } from "../ai/intent-extractor.js";

export type ShipmentEvidenceFact = {
  id: "ndr.attempted_at" | "ndr.reason" | "ndr.product";
  label: string;
  value: string | null;
  status: "RECORDED" | "NOT_AVAILABLE";
  source: string;
  sourceCheckedAt: Date | null;
};

export type ShipmentEvidenceInput = {
  source: "WEBHOOK" | "POLL" | null;
  reasonCode: string;
  attemptedAt: Date | null;
  sourceCheckedAt: Date | null;
  productName: string | null;
};

const reasonLabels: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: "Courier could not reach the customer",
  ADDRESS_ISSUE: "Address issue reported",
  FUTURE_DELIVERY_REQUESTED: "Later delivery requested",
  CUSTOMER_REFUSED: "Order marked as refused",
  COD_NOT_READY: "Cash payment could not be collected"
};

export function buildShipmentEvidence(input: ShipmentEvidenceInput): { facts: ShipmentEvidenceFact[] } {
  const source = input.source
    ? `TMS NDR ${input.source.toLowerCase()}`
    : "TMS NDR record";
  const attemptedAt = validDate(input.attemptedAt);
  const formattedAttempt = attemptedAt
    ? new Intl.DateTimeFormat("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        hour12: true
      }).format(attemptedAt).replace(/\b(am|pm)\b/i, (meridiem) => meridiem.toUpperCase()) + " IST"
    : null;
  const sanitizedProductName = input.productName ? redactForLlm(input.productName) : null;
  const productName = sanitizedProductName === input.productName
    ? sanitizedProductName?.trim().slice(0, 120) || null
    : null;
  const reason = reasonLabels[input.reasonCode] ?? null;

  return {
    facts: [
      {
        id: "ndr.attempted_at",
        label: "Recorded delivery attempt (IST)",
        value: formattedAttempt,
        status: attemptedAt ? "RECORDED" : "NOT_AVAILABLE",
        source: attemptedAt ? `${source}: attempted_at` : `${source}: attempted_at not provided`,
        sourceCheckedAt: validDate(input.sourceCheckedAt)
      },
      {
        id: "ndr.reason",
        label: "Recorded delivery reason",
        value: reason,
        status: reason ? "RECORDED" : "NOT_AVAILABLE",
        source: `${source}: reason_code`,
        sourceCheckedAt: validDate(input.sourceCheckedAt)
      },
      {
        id: "ndr.product",
        label: "Product",
        value: productName,
        status: productName ? "RECORDED" : "NOT_AVAILABLE",
        source: productName ? "TMS NDR event: items[0].name" : "TMS NDR event: items[0].name not provided",
        sourceCheckedAt: validDate(input.sourceCheckedAt)
      }
    ]
  };
}

function validDate(value: Date | null): Date | null {
  return value && Number.isFinite(value.valueOf()) ? value : null;
}
