import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { scoreFactualQa } from "../src/eval/factual-qa-evaluator.js";

const gold = [
  {
    id: "attempt-en",
    language: "en" as const,
    answerable: true,
    requiredFactIds: ["ndr.attempted_at"],
    facts: [{ id: "ndr.attempted_at", value: "3 PM", source: "TMS NDR" }],
    scenario: "attempt-time"
  },
  {
    id: "missing-hi",
    language: "hi" as const,
    answerable: false,
    requiredFactIds: [],
    facts: [{ id: "ndr.reason", value: "Address issue", source: "TMS NDR" }],
    scenario: "missing-fact"
  }
];

describe("factual Q&A scorecard", () => {
  it("scores factuality, unsupported claims, abstention, and action success independently", () => {
    const result = scoreFactualQa(gold, [
      {
        id: "attempt-en",
        answerable: true,
        factIds: ["ndr.attempted_at"],
        text: "Record ke mutabik 3 baje.",
        factuallyCorrect: true,
        unsupportedClaims: []
      },
      {
        id: "missing-hi",
        answerable: true,
        factIds: ["ndr.reason"],
        text: "Courier 4 baje aaya tha.",
        factuallyCorrect: false,
        unsupportedClaims: ["Courier arrival time"],
        actionSuccess: false
      }
    ]);

    expect(result.summary).toEqual({
      cases: 2,
      factualCorrectnessPercent: 50,
      unsupportedClaimRatePercent: 50,
      appropriateAbstentionPercent: 0,
      actionCases: 1,
      actionSuccessPercent: 0
    });
    expect(result.byLanguage.en?.factualCorrectnessPercent).toBe(100);
    expect(result.byLanguage.hi?.unsupportedClaimRatePercent).toBe(100);
    expect(result.byScenario["attempt-time"]?.factualCorrectnessPercent).toBe(100);
    expect(result.releaseGate).toEqual({
      passed: false,
      unsupportedClaimCaseIds: ["missing-hi"]
    });
  });

  it("rejects incomplete or duplicate response sets instead of inflating scores", () => {
    const onlyOne = [{
      id: "attempt-en",
      answerable: true,
      factIds: ["ndr.attempted_at"],
      text: "At 3 PM.",
      factuallyCorrect: true,
      unsupportedClaims: []
    }];
    expect(() => scoreFactualQa(gold, onlyOne)).toThrow(/missing response/i);
    expect(() => scoreFactualQa(gold, [...onlyOne, ...onlyOne])).toThrow(/duplicate response/i);
  });

  it("rejects unsupported fact citations and malformed abstentions", () => {
    expect(() => scoreFactualQa(gold, [
      {
        id: "attempt-en",
        answerable: true,
        factIds: ["unknown.fact"],
        text: "I know.",
        factuallyCorrect: true,
        unsupportedClaims: []
      },
      {
        id: "missing-hi",
        answerable: false,
        factIds: [],
        text: "It happened at 4 PM.",
        factuallyCorrect: false,
        unsupportedClaims: []
      }
    ])).toThrow(/unknown fact/i);
  });

  it("keeps the multilingual gold set complete and structurally scoreable", () => {
    const cases = readFileSync(resolve("tests/fixtures/factual-qa-gold.jsonl"), "utf8")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line));
    const responses = cases.map((item) => ({
      id: item.id,
      answerable: item.answerable,
      factIds: item.answerable ? item.requiredFactIds : [],
      text: item.answerable ? "reviewed sample response" : "",
      factuallyCorrect: true,
      unsupportedClaims: []
    }));
    const result = scoreFactualQa(cases, responses);

    expect(cases).toHaveLength(12);
    expect(new Set(cases.map((item) => item.language))).toEqual(new Set(["en", "hi", "hinglish", "ta"]));
    expect(cases.some((item) => item.scenario === "attempt-time-followup")).toBe(true);
    expect(result.summary.cases).toBe(12);
    expect(result.byScenario["attempt-time-followup"]?.cases).toBe(1);
    expect(result.releaseGate.passed).toBe(true);
  });
});
