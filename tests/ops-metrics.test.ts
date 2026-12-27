import { describe, expect, it } from "vitest";
import { calculateOpsMetrics, type MetricCohortAssignment, type MetricOutcome } from "../src/ops/metrics.js";

describe("operations metrics", () => {
  it("reports final delivery outcomes separately from successful TMS writes", () => {
    const start = new Date("2026-12-22T10:00:00.000Z");
    const assignments: MetricCohortAssignment[] = [
      { awb: "T1", ndrId: "N1", cohort: "TREATMENT" },
      { awb: "T2", ndrId: "N2", cohort: "TREATMENT" },
      { awb: "C1", ndrId: "N3", cohort: "CONTROL" },
      { awb: "C2", ndrId: "N4", cohort: "CONTROL" },
      { awb: "H1", ndrId: "N5", cohort: "HISTORICAL" }
    ];
    const outcomes: MetricOutcome[] = [
      { awb: "T1", ndrId: "N1", cohort: "TREATMENT", outcome: "RTO", occurredAt: start },
      { awb: "T1", ndrId: "N1", cohort: "TREATMENT", outcome: "DELIVERED", occurredAt: new Date(start.valueOf() + 60_000) },
      { awb: "T2", ndrId: "N2", cohort: "TREATMENT", outcome: "RTO", occurredAt: start },
      { awb: "C1", ndrId: "N3", cohort: "CONTROL", outcome: "DELIVERED", occurredAt: start },
      { awb: "H1", ndrId: "N5", cohort: "HISTORICAL", outcome: "DELIVERED", occurredAt: start }
    ];
    const result = calculateOpsMetrics([
      { status: "RESOLVED", owner: "AUTOMATION", createdAt: start, updatedAt: new Date(start.valueOf() + 30 * 60_000) },
      { status: "HUMAN_QUEUE", owner: "HUMAN", createdAt: start, updatedAt: start }
    ], [
      { awb: "T1", status: "SUCCEEDED", type: "REATEMPT" },
      { awb: "T1", status: "SUCCEEDED", type: "ADDRESS_UPDATE" },
      { awb: "T2", status: "FAILED", type: "RTO" }
    ], 4, assignments, outcomes);

    expect(result).toMatchObject({
      inboxOpen: 4,
      contacted: 2,
      resolved: 1,
      successfulTmsWrites: 2,
      reportedDelivered: 2,
      reportedRto: 1,
      outcomeCoveragePercent: 75,
      medianTimeToResolveMinutes: 30,
      pilot: {
        treatment: { assigned: 2, outcomesReported: 2, delivered: 1, rto: 1, deliveryRatePercent: 50 },
        control: { assigned: 2, outcomesReported: 1, delivered: 1, rto: 0, deliveryRatePercent: 100 }
      }
    });
    expect(result).not.toHaveProperty("rescued");
    expect(result).not.toHaveProperty("rescuedPercent");
  });

  it("does not produce outcome rates before an authoritative outcome is recorded", () => {
    const result = calculateOpsMetrics([], [], 0, [
      { awb: "T1", ndrId: "N1", cohort: "TREATMENT" },
      { awb: "C1", ndrId: "N2", cohort: "CONTROL" }
    ]);

    expect(result.outcomeCoveragePercent).toBe(0);
    expect(result.pilot.treatment.deliveryRatePercent).toBeNull();
    expect(result.pilot.control.deliveryRatePercent).toBeNull();
  });
});
