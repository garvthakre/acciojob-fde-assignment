import { describe, expect, it } from "vitest";
import { choosePilotCohort, toNdrInboxRecord } from "../src/ingestion/types.js";

describe("NDR ingestion privacy boundary", () => {
  it("assigns exactly the first ten random buckets to the control cohort", () => {
    expect(choosePilotCohort(0)).toBe("CONTROL");
    expect(choosePilotCohort(9)).toBe("CONTROL");
    expect(choosePilotCohort(10)).toBe("TREATMENT");
    expect(choosePilotCohort(99)).toBe("TREATMENT");
    expect(() => choosePilotCohort(100)).toThrow(/0 to 99/);
  });

  it("keeps only the NDR fields needed for operations", () => {
    const record = toNdrInboxRecord({
      ndr_id: "NDR1", awb: "DLV1", brand: "Brand", reason_code: "ADDRESS_ISSUE", attempted_at: "2026-12-22T10:00:00.000Z", payment_mode: "COD",
      customer: { preferred_language: "en" }, address: { city: "Mumbai" }
    });
    expect(record).toEqual({ awb: "DLV1", ndrId: "NDR1", brand: "Brand", reasonCode: "ADDRESS_ISSUE", attemptedAt: new Date("2026-12-22T10:00:00.000Z") });
    expect(JSON.stringify(record)).not.toContain("customer");
    expect(JSON.stringify(record)).not.toContain("Mumbai");
  });
});
