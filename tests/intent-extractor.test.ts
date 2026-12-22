import { describe, expect, it } from "vitest";
import { DisabledIntentExtractor, redactForLlm } from "../src/ai/intent-extractor.js";

describe("LLM intent-extraction guardrails", () => {
  it("masks phone, email and pincode values", () => {
    expect(redactForLlm("Call 9876543210 or a@b.com; pin 560038")).toBe("Call [PHONE] or [EMAIL]; pin [PINCODE]");
  });

  it("does not send address-like text to the LLM", () => {
    expect(redactForLlm("Flat 302, Shanti Apartments, near SBI ATM, pincode 560038")).toBeNull();
  });

  it("returns no result when the provider is disabled", async () => {
    await expect(new DisabledIntentExtractor().extract({
      text: "25 Dec", reason: "CUSTOMER_NOT_REACHABLE", language: "en", todayIst: "2026-12-21"
    })).resolves.toBeNull();
  });
});
