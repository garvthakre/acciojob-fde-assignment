import { describe, expect, it } from "vitest";
import { DisabledIntentExtractor, redactForLlm, sanitizeHistory } from "../src/ai/intent-extractor.js";

describe("LLM intent-extraction guardrails", () => {
  it("masks phone, email and pincode values including formatted Indian numbers", () => {
    expect(redactForLlm("Call 9876543210 or a@b.com; pin 560038")).toBe("Call [PHONE] or [EMAIL]; pin [PINCODE]");
    expect(redactForLlm("Reach me on +91 98765-43210 or 09876543210")).toBe("Reach me on [PHONE] or [PHONE]");
    expect(redactForLlm("Alt number 98765 43210")).toBe("Alt number [PHONE]");
  });

  it("does not send address-like text to the LLM", () => {
    expect(redactForLlm("Flat 302, Shanti Apartments, near SBI ATM, pincode 560038")).toBeNull();
    expect(redactForLlm("Sector 21, Indiranagar, Gali 4, 2nd Floor")).toBeNull();
  });

  it("redacts PII and caps recent history passed to the LLM", () => {
    const cleaned = sanitizeHistory([
      { role: "customer", text: "old 1" },
      { role: "agent", text: "old 2" },
      { role: "customer", text: "Flat 10, near temple, 560038" },
      { role: "agent", text: "Call 9876543210" },
      { role: "customer", text: "anytime" }
    ]);
    expect(cleaned).toHaveLength(4);
    expect(cleaned[1]?.text).toBe("[ADDRESS REDACTED]");
    expect(cleaned[2]?.text).toBe("Call [PHONE]");
    expect(cleaned[3]?.text).toBe("anytime");
  });

  it("returns no result when the provider is disabled", async () => {
    await expect(new DisabledIntentExtractor().extract({
      text: "25 Dec", reason: "CUSTOMER_NOT_REACHABLE", language: "en", todayIst: "2026-12-21"
    })).resolves.toBeNull();
  });
});
