import { describe, expect, it } from "vitest";
import { calculateOpsMetrics } from "../src/ops/metrics.js";

describe("operations metrics", () => {
  it("counts rescues separately from RTO and calculates median resolve time", () => {
    const start = new Date("2026-12-22T10:00:00.000Z");
    const result = calculateOpsMetrics([
      { status: "RESOLVED", owner: "AUTOMATION", createdAt: start, updatedAt: new Date("2026-12-22T10:30:00.000Z") },
      { status: "RESOLVED", owner: "HUMAN", createdAt: start, updatedAt: new Date("2026-12-22T11:30:00.000Z") }
    ], [
      { status: "SUCCEEDED", type: "REATEMPT" }, { status: "SUCCEEDED", type: "RTO" }, { status: "UNKNOWN", type: "PREPAID" }
    ], 7);
    expect(result).toMatchObject({ inboxOpen: 7, contacted: 2, resolved: 2, rescued: 1, rto: 1, humanOwned: 1, rescuedPercent: 50, medianTimeToResolveMinutes: 60 });
  });
});
