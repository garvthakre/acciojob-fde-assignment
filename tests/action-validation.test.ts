import { describe, expect, it } from "vitest";
import { validateReattempt } from "../src/actions/validation.js";

describe("re-attempt validation", () => {
  const saturdayIst = new Date("2026-12-19T12:00:00.000Z"); // 17:30 IST, Saturday

  it("rejects Sunday even when it falls within the next three days", () => {
    expect(() => validateReattempt({ date: "2026-12-20", slot: "morning" }, saturdayIst)).toThrow("Sunday");
  });

  it("accepts a valid weekday in the three-day window", () => {
    expect(() => validateReattempt({ date: "2026-12-21", slot: "evening" }, saturdayIst)).not.toThrow();
  });

  it("rejects a date beyond the permitted window", () => {
    expect(() => validateReattempt({ date: "2026-12-23", slot: "afternoon" }, saturdayIst)).toThrow("three days");
  });
});
