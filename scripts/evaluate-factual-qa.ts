import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { scoreFactualQa, type FactualQaGoldCase, type FactualQaModelResponse } from "../src/eval/factual-qa-evaluator.js";

const goldPath = resolve("tests/fixtures/factual-qa-gold.jsonl");
const responsePath = readResponsePath(process.argv.slice(2));
if (!responsePath) {
  throw new Error("Usage: npm run eval:factual-qa -- <reviewed-responses.jsonl>");
}
if (!existsSync(responsePath)) throw new Error(`Response file not found: ${responsePath}`);

const responseSchema = z.object({
  id: z.string().min(1),
  answerable: z.boolean(),
  factIds: z.array(z.string()),
  text: z.string(),
  factuallyCorrect: z.boolean(),
  unsupportedClaims: z.array(z.string()),
  actionSuccess: z.boolean().nullable().optional()
}).strict();

function readJsonLines<T>(path: string, parse: (value: unknown) => T): T[] {
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line, index) => {
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        throw new Error(`Invalid JSON in ${path}:${index + 1}`);
      }
      return parse(value);
    });
}

const goldCases = readJsonLines(goldPath, parseGoldCase);
const responses = readJsonLines(responsePath, (value) => {
  const parsed = responseSchema.safeParse(value);
  if (!parsed.success) throw new Error(`Invalid response row: ${parsed.error.issues[0]?.message ?? "schema mismatch"}`);
  return parsed.data as FactualQaModelResponse;
});

console.log("Scores include reviewer-provided factuality and unsupported-claim annotations.");
const result = scoreFactualQa(goldCases, responses);
console.log(JSON.stringify(result, null, 2));
if (!result.releaseGate.passed) process.exitCode = 1;

function parseGoldCase(value: unknown): FactualQaGoldCase {
  const schema = z.object({
    id: z.string().min(1),
    language: z.enum(["en", "hi", "hinglish", "ta"]),
    turns: z.array(z.object({ role: z.enum(["customer", "agent"]), text: z.string() })),
    facts: z.array(z.object({ id: z.string(), value: z.string(), source: z.string() })),
    answerable: z.boolean(),
    requiredFactIds: z.array(z.string()),
    scenario: z.string()
  }).strict();
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new Error(`Invalid gold case: ${parsed.error.issues[0]?.message ?? "schema mismatch"}`);
  return parsed.data;
}

function readResponsePath(args: string[]): string | null {
  const flagIndex = args.indexOf("--responses");
  const candidate = flagIndex >= 0 ? args[flagIndex + 1] : args.find((argument) => !argument.startsWith("-"));
  return candidate ? resolve(candidate) : null;
}
