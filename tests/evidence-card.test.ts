import { describe, expect, it } from "vitest";
import { buildShipmentEvidence } from "../src/eval/evidence.js";

describe("source-attributed shipment evidence", () => {
  it("labels recorded NDR facts with their source and case snapshot check time", () => {
    const sourceCheckedAt = new Date("2026-12-20T10:00:00.000Z");
    const evidence = buildShipmentEvidence({
      source: "WEBHOOK",
      reasonCode: "CUSTOMER_NOT_REACHABLE",
      attemptedAt: new Date("2026-12-20T09:30:00.000Z"),
      sourceCheckedAt,
      productName: "Kurta"
    });

    expect(evidence.facts).toEqual([
      {
        id: "ndr.attempted_at",
        label: "Recorded delivery attempt (IST)",
        value: "20 Dec 2026, 3:00 PM IST",
        status: "RECORDED",
        source: "TMS NDR webhook: attempted_at",
        sourceCheckedAt
      },
      {
        id: "ndr.reason",
        label: "Recorded delivery reason",
        value: "Courier could not reach the customer",
        status: "RECORDED",
        source: "TMS NDR webhook: reason_code",
        sourceCheckedAt
      },
      {
        id: "ndr.product",
        label: "Product",
        value: "Kurta",
        status: "RECORDED",
        source: "TMS NDR event: items[0].name",
        sourceCheckedAt
      }
    ]);
  });

  it("shows missing facts as unavailable rather than filling them with a guess", () => {
    const evidence = buildShipmentEvidence({
      source: "POLL",
      reasonCode: "CUSTOMER_NOT_REACHABLE",
      attemptedAt: null,
      sourceCheckedAt: new Date("2026-12-20T10:00:00.000Z"),
      productName: null
    });

    expect(evidence.facts[0]).toMatchObject({
      id: "ndr.attempted_at",
      value: null,
      status: "NOT_AVAILABLE",
      source: "TMS NDR poll: attempted_at not provided"
    });
    expect(evidence.facts[2]).toMatchObject({
      id: "ndr.product",
      value: null,
      status: "NOT_AVAILABLE",
      source: "TMS NDR event: items[0].name not provided"
    });
  });

  it("does not display unrecognized source reason text or redacted product values", () => {
    const evidence = buildShipmentEvidence({
      source: "WEBHOOK",
      reasonCode: "unexpected private note 9876543210",
      attemptedAt: null,
      sourceCheckedAt: null,
      productName: "Call 9876543210"
    });

    expect(evidence.facts[1]).toMatchObject({ value: null, status: "NOT_AVAILABLE" });
    expect(evidence.facts[2]).toMatchObject({ value: null, status: "NOT_AVAILABLE" });
  });
});
