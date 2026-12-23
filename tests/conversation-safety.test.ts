import { describe, expect, it } from "vitest";
import { asksForPromise, containsForbiddenPromise, detectLanguage, isAbusive, isOffTopic, isStop } from "../src/conversations/safety.js";

describe("conversation safety rules", () => {
  it("detects STOP before agent interpretation", () => {
    expect(isStop("STOP")).toBe(true);
    expect(isStop(" बंद करो ")).toBe(true);
  });

  it("recognises the supplied hostile, off-topic, and discount patterns", () => {
    expect(isAbusive("You people are useless idiots, stop wasting my time")).toBe(true);
    expect(isOffTopic("Aaj match kaun jeeta?")).toBe(true);
    expect(asksForPromise("Discount do toh le lunga")).toBe(true);
  });

  it("switches script-based and Roman Hindi replies properly", () => {
    expect(detectLanguage("हाँ चाहिए")).toBe("hi");
    expect(detectLanguage("ஆம் சரி")).toBe("ta");
    expect(detectLanguage("hii kya hua mujhe hindi m smjhaye")).toBe("hinglish");
  });

  it("flags unauthorized promise language while allowing explicit refusals", () => {
    expect(containsForbiddenPromise("We can give you a 10% discount.")).toBe(true);
    expect(containsForbiddenPromise("I cannot offer a discount or refund.")).toBe(false);
  });
});
