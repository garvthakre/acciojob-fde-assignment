import { describe, expect, it } from "vitest";
import { calculateOpsMetrics } from "../src/ops/metrics.js";

describe("operations metrics", () => {
  it("counts rescues separately from RTO and calculates median resolve time", () => {
    const start = new Date("2026-12-22T10:00:00.000Z");
    const result = calculateOpsMetrics([
      { status: "RESOLVED", owner: "AUTOMATION", createdAt: start, updatedAt: new Date("2026-12-22T10:30:00.000Z") },
      { status: "RESOLVED", owner: "HUMAN", createdAt: start, updatedAt: new Date("2026-12-22T11:30:00.000Z") },
      { status: "OPTED_OUT", owner: "AUTOMATION", createdAt: start, updatedAt: start },
      { status: "HUMAN_QUEUE", owner: "AUTOMATION", createdAt: start, updatedAt: start },
      { status: "HUMAN_OWNED", owner: "HUMAN", createdAt: start, updatedAt: start }
    ], [
      { status: "SUCCEEDED", type: "REATEMPT" }, { status: "SUCCEEDED", type: "RTO" }, { status: "UNKNOWN", type: "PREPAID" }
    ], 7, 1.5);
    expect(result).toMatchObject({
      inboxOpen: 7, contacted: 5, resolved: 2, rescued: 1, rto: 1, humanOwned: 2,
      optOuts: 1, humanHandoffs: 2, rescuedPercent: 20, medianTimeToResolveMinutes: 60, estimatedCostPerRescuedInr: 7.5
    });
  });

  it("deduplicates rescued and RTO shipments by AWB", () => {
    const start = new Date("2026-12-22T10:00:00.000Z");
    const result = calculateOpsMetrics([
      { awb: "DLV1", status: "RESOLVED", owner: "AUTOMATION", createdAt: start, updatedAt: start },
      { awb: "DLV2", status: "RESOLVED", owner: "AUTOMATION", createdAt: start, updatedAt: start }
    ], [
      { awb: "DLV1", status: "SUCCEEDED", type: "ADDRESS_UPDATE" },
      { awb: "DLV1", status: "SUCCEEDED", type: "REATEMPT" },
      { awb: "DLV2", status: "SUCCEEDED", type: "RTO" },
      { awb: "DLV2", status: "SUCCEEDED", type: "RTO" }
    ], 3, 2);
    expect(result).toMatchObject({ inboxOpen: 3, rescued: 1, rto: 1, rescuedPercent: 50, estimatedCostPerRescuedInr: 4 });
  });
});
