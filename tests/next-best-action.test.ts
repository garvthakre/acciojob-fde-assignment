import { describe, expect, it } from "vitest";
import { recommendNextBestAction } from "../src/ops/next-best-action.js";

describe("explainable next-best-action rules", () => {
  it("keeps control cohort cases on the desk workflow", () => {
    expect(recommendNextBestAction({
      reason: "CUSTOMER_NOT_REACHABLE",
      status: "UNCONTACTED",
      owner: "AUTOMATION",
      cohort: "CONTROL"
    })).toMatchObject({
      action: "Continue the existing desk workflow",
      basis: "COHORT_POLICY"
    });
  });

  it("recommends reason-specific customer questions without issuing actions", () => {
    const address = recommendNextBestAction({
      reason: "ADDRESS_ISSUE",
      status: "UNCONTACTED",
      owner: "AUTOMATION"
    });
    expect(address.action).toMatch(/confirm the complete delivery address/i);
    expect(address.rationale).toContain("ADDRESS_ISSUE");
    expect(address.basis).toBe("NDR_REASON");
  });

  it("prioritizes unresolved TMS writes and human-owned cases for operator review", () => {
    expect(recommendNextBestAction({
      reason: "COD_NOT_READY",
      status: "PENDING_WRITE",
      owner: "AUTOMATION"
    }).basis).toBe("CONVERSATION_STATE");
    expect(recommendNextBestAction({
      reason: "COD_NOT_READY",
      status: "HUMAN_OWNED",
      owner: "HUMAN"
    }).action).toMatch(/human-assisted recovery/i);
  });

  it("does not invent a rule for an unsupported reason", () => {
    expect(recommendNextBestAction({
      reason: "UNRECOGNIZED",
      status: "OPEN",
      owner: "AUTOMATION"
    })).toMatchObject({ basis: "NDR_REASON", action: "Review the NDR and verify its source details" });
  });
});
