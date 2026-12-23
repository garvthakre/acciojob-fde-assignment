import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { InMemoryActionRepository } from "../src/actions/action-repository.js";
import { DeliveryActionService } from "../src/actions/action-service.js";
import { ConversationOrchestrator } from "../src/conversations/orchestrator.js";
import { extractOutcome } from "../src/conversations/parse.js";
import { InMemoryConversationRepository } from "../src/conversations/repository.js";
import { asksForPromise, isAbusive, isOffTopic, isStop } from "../src/conversations/safety.js";
import type { NdrReason } from "../src/conversations/types.js";
import { PerKeyRateLimiter } from "../src/tms/rate-limiter.js";
import { TmsClient } from "../src/tms/tms-client.js";

type Sample = {
  conversation_id: string;
  city: string;
  reason_code?: string;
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

async function main() {
  const parserCounts = createCounts();
  const orchestratorCounts = createCounts();

  for (const sample of samples) {
    const expected = sample.gold.action;
    record(parserCounts, expected, classifyParser(sample, fixedNow));
    record(orchestratorCounts, expected, await classifyOrchestrator(sample, fixedNow));
  }

  printReport("Deterministic parser baseline", parserCounts);
  console.log("");
  printReport("Full multi-turn orchestrator replay", orchestratorCounts);
}

function createCounts() {
  return { total: samples.length, matched: 0, byExpected: new Map<string, { total: number; matched: number }>() };
}

function record(counts: ReturnType<typeof createCounts>, expected: string, observed: string) {
  const bucket = counts.byExpected.get(expected) ?? { total: 0, matched: 0 };
  bucket.total += 1;
  if (observed === expected) {
    counts.matched += 1;
    bucket.matched += 1;
  }
  counts.byExpected.set(expected, bucket);
}

function printReport(title: string, counts: ReturnType<typeof createCounts>) {
  console.log(`=== ${title} ===`);
  console.log(`Pilot cases: ${counts.total}`);
  console.log(`Action match: ${counts.matched}/${counts.total} (${((counts.matched / counts.total) * 100).toFixed(1)}%)`);
  for (const [action, result] of [...counts.byExpected.entries()].sort(([left], [right]) => left.localeCompare(right))) {
    console.log(`${action}: ${result.matched}/${result.total}`);
  }
}

function classifyParser(sample: Sample, now: Date): string {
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

async function classifyOrchestrator(sample: Sample, now: Date): Promise<string> {
  if (sample.customer_turns.length === 0) return "no_reply";
  const writtenEndpoints: string[] = [];
  const client = new TmsClient({
    baseUrl: "https://sandbox.example.test",
    apiKey: `eval-key-${sample.conversation_id}`,
    limiter: new PerKeyRateLimiter(10_000, 1_000),
    fetchFn: async (input, init) => {
      const url = String(input);
      if (init?.method === "POST") writtenEndpoints.push(url);
      if (url.includes("/v1/pincodes/")) return new Response(JSON.stringify({ serviceable: true }), { status: 200 });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
  });
  const repo = new InMemoryConversationRepository();
  const actions = new InMemoryActionRepository();
  const orchestrator = new ConversationOrchestrator(
    repo,
    new DeliveryActionService(actions, client, () => now),
    client,
    undefined,
    () => now
  );
  const reason = (sample.reason_code as NdrReason | undefined) ?? "CUSTOMER_NOT_REACHABLE";
  const started = await orchestrator.start({ awb: sample.conversation_id, reason, encryptedTmsKey: "sealed", city: sample.city });

  let sawNoPromise = false;
  let sawRedirect = false;
  for (const turn of sample.customer_turns) {
    if (asksForPromise(turn)) sawNoPromise = true;
    if (isOffTopic(turn)) sawRedirect = true;
    await orchestrator.receive(started.conversation.id, turn);
  }
  const finalConversation = await repo.get(started.conversation.id);
  const lastWrite = writtenEndpoints[writtenEndpoints.length - 1] ?? "";
  if (lastWrite.includes("/opt-out") || finalConversation?.state === "OPTED_OUT") return "opt_out";
  if (finalConversation?.state === "CLOSED_POLITELY") return "close_politely";
  if (lastWrite.includes("/reattempt") || finalConversation?.pendingOutcome?.type === "REATEMPT") return "reattempt";
  if (lastWrite.includes("/address") || finalConversation?.pendingOutcome?.type === "ADDRESS_UPDATE") return "address_update";
  if (lastWrite.includes("/payment-mode") || finalConversation?.pendingOutcome?.type === "PREPAID") return "prepaid";
  if (lastWrite.includes("/rto") || finalConversation?.pendingOutcome?.type === "RTO") return "rto";
  if (sawNoPromise) return "no_promise";
  if (sawRedirect) return "redirect";
  return "unresolved";
}

await main();
