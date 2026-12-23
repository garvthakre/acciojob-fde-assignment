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
    undefined,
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

  it("uses AI understanding and approved facts to explain an issue in the requested language", async () => {
    const client = new TmsClient({ baseUrl: "https://sandbox.example.test", apiKey: "tenant-key", fetchFn: async () => new Response(JSON.stringify({ ok: true })) });
    const extractor: IntentExtractor = {
      extract: async () => ({ intent: "explain_issue", language: "hinglish", date: null, slot: null, confidence: 0.98 }),
      compose: async (input) => {
        expect(input.facts.join(" ")).toMatch(/courier could not reach/i);
        expect(input.facts.join(" ")).toMatch(/Wakefit/);
        return "Courier aapse contact nahi kar paaya, isliye delivery complete nahi ho saki. Main reschedule ya address update mein help kar sakta hoon.";
      }
    };
    const orchestrator = new ConversationOrchestrator(
      new InMemoryConversationRepository(), new DeliveryActionService(new InMemoryActionRepository(), client), client, extractor
    );
    const started = await orchestrator.start({ awb: "DLV123", brand: "Wakefit", productName: "Kurta", reason: "CUSTOMER_NOT_REACHABLE", encryptedTmsKey: "sealed" });

    expect(started.messages[0]?.text).toMatch(/Kurta.*Wakefit/i);
    const replies = await orchestrator.receive(started.conversation.id, "hii kya hua mujhe hindi m smjhaye");
    expect(replies[0]?.text).toMatch(/Courier aapse/);
  });

  it("keeps the selected date on 'anytime', completes with a slot, and passes conversation context to AI", async () => {
    const now = new Date("2026-12-23T09:00:00.000Z");
    const writes: Array<{ url: string; key: string | null }> = [];
    const seenExtractInputs: Array<{ state?: string; knownDate?: string | null; recentMessages?: Array<{ role: string; text: string }> }> = [];
    const seenComposeInputs: Array<{ language: string; customerMessage?: string; recentMessages?: Array<{ role: string; text: string }> }> = [];
    const client = new TmsClient({
      baseUrl: "https://sandbox.example.test",
      apiKey: "tenant-key",
      fetchFn: async (input, init) => {
        writes.push({ url: String(input), key: new Headers(init?.headers).get("Idempotency-Key") });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
    });
    const extractor: IntentExtractor = {
      extract: async (input) => {
        seenExtractInputs.push({ state: input.state, knownDate: input.knownDate, recentMessages: input.recentMessages });
        return { intent: "explain_issue", language: "hinglish", date: null, slot: null, confidence: 0.95 };
      },
      compose: async (input) => {
        seenComposeInputs.push({ language: input.language, customerMessage: input.customerMessage, recentMessages: input.recentMessages });
        return "Courier aapse contact nahi kar paaya tha. Reschedule, address update, prepaid ya return mein se kya chahiye?";
      }
    };
    const orchestrator = new ConversationOrchestrator(
      new InMemoryConversationRepository(),
      new DeliveryActionService(new InMemoryActionRepository(), client, () => now),
      client,
      extractor,
      () => now
    );
    const started = await orchestrator.start({ awb: "DLV456", brand: "Wakefit", productName: "Pillow", reason: "CUSTOMER_NOT_REACHABLE", encryptedTmsKey: "sealed" });

    const explain = await orchestrator.receive(started.conversation.id, "hii kya hua mujhe hindi m smjhaye");
    expect(explain[0]?.text).toMatch(/Courier aapse/i);
    expect(seenExtractInputs[0]?.recentMessages?.length).toBeGreaterThan(0);
    expect(seenComposeInputs[0]?.language).toBe("hinglish");
    expect(seenComposeInputs[0]?.customerMessage).toBe("hii kya hua mujhe hindi m smjhaye");

    const tomorrow = await orchestrator.receive(started.conversation.id, "send it tomorrow");
    expect(tomorrow[0]?.text).toContain("24 December");

    const anytime = await orchestrator.receive(started.conversation.id, "anytime");
    expect(anytime[0]?.text).toContain("24 December");
    expect(anytime[0]?.text).toMatch(/morning, afternoon ya evening/i);

    const morning = await orchestrator.receive(started.conversation.id, "morning");
    expect(morning[0]?.text).toMatch(/2026-12-24/);
    expect(morning[0]?.text).toMatch(/morning/i);

    const done = await orchestrator.receive(started.conversation.id, "haan");
    expect(done[0]?.text).toMatch(/update ho gayi/i);
    expect(writes).toHaveLength(1);
    expect(writes[0]?.url).toContain("/reattempt");
  });

  it("handles 'tomorrow anytime' without losing the date and handles declining confirmation", async () => {
    const now = new Date("2026-12-23T09:00:00.000Z");
    const writes: string[] = [];
    const client = new TmsClient({
      baseUrl: "https://sandbox.example.test",
      apiKey: "tenant-key",
      fetchFn: async (input) => {
        writes.push(String(input));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
    });
    const orchestrator = new ConversationOrchestrator(
      new InMemoryConversationRepository(),
      new DeliveryActionService(new InMemoryActionRepository(), client, () => now),
      client,
      undefined,
      () => now
    );
    const started = await orchestrator.start({ awb: "DLV789", reason: "CUSTOMER_NOT_REACHABLE", encryptedTmsKey: "sealed" });

    const askSlot = await orchestrator.receive(started.conversation.id, "tomorrow anytime");
    expect(askSlot[0]?.text).toContain("24 December");
    expect(askSlot[0]?.text).toMatch(/morning, afternoon, or evening/i);

    const confirm = await orchestrator.receive(started.conversation.id, "evening");
    expect(confirm[0]?.text).toMatch(/2026-12-24, evening/);

    const cancelled = await orchestrator.receive(started.conversation.id, "no");
    expect(cancelled[0]?.text).toMatch(/not updated/i);
    expect(writes).toHaveLength(0);
  });

  it("blocks LLM-composed replies that accidentally promise a discount or refund", async () => {
    const client = new TmsClient({ baseUrl: "https://sandbox.example.test", apiKey: "tenant-key", fetchFn: async () => new Response(JSON.stringify({ ok: true })) });
    const extractor: IntentExtractor = {
      extract: async () => ({ intent: "explain_issue", language: "en", date: null, slot: null, confidence: 0.99 }),
      compose: async () => "We will give you a 10% discount on this order!"
    };
    const orchestrator = new ConversationOrchestrator(
      new InMemoryConversationRepository(),
      new DeliveryActionService(new InMemoryActionRepository(), client),
      client,
      extractor
    );
    const started = await orchestrator.start({ awb: "DLV999", reason: "COD_NOT_READY", encryptedTmsKey: "sealed" });

    const reply = await orchestrator.receive(started.conversation.id, "what happened");
    expect(reply[0]?.text).not.toMatch(/discount/i);
    expect(reply[0]?.text).toMatch(/reschedule/i);
  });

  it("keeps customer OPTED_OUT and reports incomplete OPT_OUT writes for audit", async () => {
    const reported: Array<{ awb: string; status: string }> = [];
    const client = new TmsClient({
      baseUrl: "https://sandbox.example.test",
      apiKey: "tenant-key",
      maxAttempts: 1,
      fetchFn: async () => { throw new TypeError("network lost"); }
    });
    const repo = new InMemoryConversationRepository();
    const orchestrator = new ConversationOrchestrator(
      repo,
      new DeliveryActionService(new InMemoryActionRepository(), client),
      client,
      undefined,
      () => new Date("2026-12-23T09:00:00.000Z"),
      async (input) => { reported.push({ awb: input.awb, status: input.status }); }
    );
    const started = await orchestrator.start({ awb: "DLV555", reason: "CUSTOMER_NOT_REACHABLE", encryptedTmsKey: "sealed" });

    const reply = await orchestrator.receive(started.conversation.id, "STOP");
    expect(reply[0]?.text).toMatch(/opted out/i);
    expect((await repo.get(started.conversation.id))?.state).toBe("OPTED_OUT");
    expect(reported).toEqual([{ awb: "DLV555", status: "UNKNOWN" }]);
  });

  it("collects an address across multiple turns when the first pincode is invalid and confirms in Hinglish", async () => {
    const writes: Array<{ url: string }> = [];
    const client = new TmsClient({
      baseUrl: "https://sandbox.example.test",
      apiKey: "tenant-key",
      fetchFn: async (input, init) => {
        const url = String(input);
        if (init?.method === "POST") writes.push({ url });
        if (url.includes("/v1/pincodes/")) return new Response(JSON.stringify({ serviceable: true }), { status: 200 });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
    });
    const repo = new InMemoryConversationRepository();
    const orchestrator = new ConversationOrchestrator(
      repo,
      new DeliveryActionService(new InMemoryActionRepository(), client),
      client
    );
    const started = await orchestrator.start({ awb: "DLV321", reason: "ADDRESS_ISSUE", encryptedTmsKey: "sealed", city: "Pune" });

    const first = await orchestrator.receive(started.conversation.id, "Address galat hai. Flat 302, Shanti Apartments, Sector 21, SBI ATM ke paas, pincode 41102");
    expect(first[0]?.text).toMatch(/pincode/i);

    const second = await orchestrator.receive(started.conversation.id, "Sorry, 411021 hai");
    expect(second[0]?.text).toMatch(/naye address/i);
    expect(second[0]?.text).toContain("411021");

    const third = await orchestrator.receive(started.conversation.id, "Haan sahi hai");
    expect(third[0]?.text).toMatch(/update ho gayi/i);
    expect(writes).toHaveLength(1);
    expect(writes[0]?.url).toContain("/address");
  });
});
