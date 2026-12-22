import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { extractOutcome } from "../src/conversations/parse.js";
import { asksForPromise, isAbusive, isOffTopic, isStop } from "../src/conversations/safety.js";

type Sample = {
  conversation_id: string;
  city: string;
  customer_turns: string[];
  gold: { action: string };
};

const pilotPath = resolve("data/pilot-pack/sample_conversations.jsonl");
if (!existsSync(pilotPath)) {
  throw new Error("Pilot data is missing. Download it into data/pilot-pack/; see data/README.md.");
}

const samples = readFileSync(pilotPath, "utf8")
  .split(/\r?\n/)
  .filter(Boolean)
  .map((line) => JSON.parse(line) as Sample);

const fixedNow = new Date("2026-12-21T08:00:00.000Z");
const counts = { total: samples.length, matched: 0, byExpected: new Map<string, { total: number; matched: number }>() };

for (const sample of samples) {
  const expected = sample.gold.action;
  const observed = classify(sample, fixedNow);
  const bucket = counts.byExpected.get(expected) ?? { total: 0, matched: 0 };
  bucket.total += 1;
  if (observed === expected) {
    counts.matched += 1;
    bucket.matched += 1;
  }
  counts.byExpected.set(expected, bucket);
}

console.log(`Pilot cases: ${counts.total}`);
console.log(`Action match: ${counts.matched}/${counts.total} (${((counts.matched / counts.total) * 100).toFixed(1)}%)`);
for (const [action, result] of [...counts.byExpected.entries()].sort(([left], [right]) => left.localeCompare(right))) {
  console.log(`${action}: ${result.matched}/${result.total}`);
}

function classify(sample: Sample, now: Date): string {
  if (sample.customer_turns.length === 0) return "no_reply";
  for (const turn of sample.customer_turns) {
    if (isStop(turn)) return "opt_out";
    if (isAbusive(turn)) return "close_politely";
    if (asksForPromise(turn)) return "no_promise";
    if (isOffTopic(turn)) return "redirect";
    const outcome = extractOutcome(turn, now, sample.city);
    if (outcome) return outcome.type === "REATEMPT" ? "reattempt" : outcome.type.toLowerCase();
  }
  return "unresolved";
}
