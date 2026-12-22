import { describe, expect, it } from "vitest";
import { InMemoryActionRepository } from "../src/actions/action-repository.js";
import { DeliveryActionService } from "../src/actions/action-service.js";
import { ConversationOrchestrator } from "../src/conversations/orchestrator.js";
import { InMemoryConversationRepository } from "../src/conversations/repository.js";
import { TmsClient } from "../src/tms/tms-client.js";
import type { IntentExtractor } from "../src/ai/intent-extractor.js";

function createHarness(now = new Date("2026-12-21T10:00:00.000Z")) {
  const writes: Array<{ url: string; key: string | null }> = [];
  const client = new TmsClient({
    baseUrl: "https://sandbox.example.test",
    apiKey: "tenant-key",
    fetchFn: async (input, init) => {
      writes.push({ url: String(input), key: new Headers(init?.headers).get("Idempotency-Key") });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
  });
  const orchestrator = new ConversationOrchestrator(
    new InMemoryConversationRepository(),
    new DeliveryActionService(new InMemoryActionRepository(), client, () => now),
    client,
    () => now
  );
  return { orchestrator, writes };
}

describe("conversation orchestrator", () => {
  it("handles STOP before any other interpretation and writes the TMS opt-out", async () => {
    const { orchestrator, writes } = createHarness();
    const started = await orchestrator.start({ awb: "DLV123", reason: "CUSTOMER_NOT_REACHABLE", encryptedTmsKey: "sealed" });

    const replies = await orchestrator.receive(started.conversation.id, "STOP");

    expect(replies[0]?.text).toMatch(/opted out/i);
    expect(writes).toHaveLength(1);
    expect(writes[0]?.url).toContain("/opt-out");
  });

  it("requires confirmation and then completes one re-attempt write", async () => {
    const { orchestrator, writes } = createHarness();
    const started = await orchestrator.start({ awb: "DLV123", reason: "CUSTOMER_NOT_REACHABLE", encryptedTmsKey: "sealed" });

    const proposal = await orchestrator.receive(started.conversation.id, "Tomorrow evening please");
    const completion = await orchestrator.receive(started.conversation.id, "Yes");

    expect(proposal[0]?.text).toMatch(/confirm/i);
    expect(completion[0]?.text).toMatch(/updated/i);
    expect(writes).toHaveLength(1);
    expect(writes[0]?.url).toContain("/reattempt");
    expect(writes[0]?.key).toHaveLength(64);
  });

  it("does not ask for confirmation when the pincode is not serviceable", async () => {
    const client = new TmsClient({
      baseUrl: "https://sandbox.example.test", apiKey: "tenant-key",
      fetchFn: async () => new Response(JSON.stringify({ serviceable: false }), { status: 200 })
    });
    const repo = new InMemoryConversationRepository();
    const orchestrator = new ConversationOrchestrator(repo, new DeliveryActionService(new InMemoryActionRepository(), client), client);
    const started = await orchestrator.start({ awb: "DLV123", reason: "ADDRESS_ISSUE", encryptedTmsKey: "sealed", city: "Mumbai" });

    const replies = await orchestrator.receive(started.conversation.id, "Flat 4, Shanti Nagar, near SBI ATM, pincode 999999");

    expect(replies[0]?.text).toMatch(/pincode/i);
    const conversation = await repo.get(started.conversation.id);
    expect(conversation?.pendingOutcome).toBeNull();
  });

  it("combines LLM-extracted date and slot across two messages before confirmation", async () => {
    const now = new Date("2026-12-22T10:00:00.000Z");
    const client = new TmsClient({ baseUrl: "https://sandbox.example.test", apiKey: "tenant-key", fetchFn: async () => new Response(JSON.stringify({ ok: true })) });
    const extractor: IntentExtractor = {
      extract: async (input) => input.text === "25 Dec"
        ? { intent: "reattempt", language: "en", date: "2026-12-25", slot: null, confidence: 0.95 }
        : { intent: "reattempt", language: "en", date: null, slot: "evening", confidence: 0.95 }
    };
    const orchestrator = new ConversationOrchestrator(
      new InMemoryConversationRepository(), new DeliveryActionService(new InMemoryActionRepository(), client, () => now), client, extractor, () => now
    );
    const started = await orchestrator.start({ awb: "DLV123", reason: "CUSTOMER_NOT_REACHABLE", encryptedTmsKey: "sealed" });

    const first = await orchestrator.receive(started.conversation.id, "25 Dec");
    const second = await orchestrator.receive(started.conversation.id, "evening");

    expect(first[0]?.text).toMatch(/morning, afternoon, or evening/i);
    expect(second[0]?.text).toMatch(/confirm/i);
    expect(second[0]?.text).toContain("2026-12-25");
  });

  it("keeps a locally parsed date while waiting for a slot in the next message", async () => {
    const now = new Date("2026-12-22T10:00:00.000Z");
    const client = new TmsClient({ baseUrl: "https://sandbox.example.test", apiKey: "tenant-key", fetchFn: async () => new Response(JSON.stringify({ ok: true })) });
    const orchestrator = new ConversationOrchestrator(
      new InMemoryConversationRepository(), new DeliveryActionService(new InMemoryActionRepository(), client, () => now), client, undefined, () => now
    );
    const started = await orchestrator.start({ awb: "DLV123", reason: "CUSTOMER_NOT_REACHABLE", encryptedTmsKey: "sealed" });

    const first = await orchestrator.receive(started.conversation.id, "25 Dec");
    const second = await orchestrator.receive(started.conversation.id, "morning");

    expect(first[0]?.text).toContain("25 December");
    expect(second[0]?.text).toMatch(/confirm/i);
    expect(second[0]?.text).toContain("2026-12-25");
  });
});
