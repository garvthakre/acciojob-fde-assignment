import { describe, expect, it } from "vitest";
import { InMemoryConversationRepository } from "../src/conversations/repository.js";
import type { Conversation, Message } from "../src/conversations/types.js";
import type { Reminder, ReminderRepository } from "../src/reminders/reminder-repository.js";
import { ReminderWorker } from "../src/reminders/reminder-worker.js";

function createFakeReminders(initial: Reminder[]) {
  const rows = [...initial];
  const sent: string[] = [];
  const cancelled: string[] = [];
  const repo = {
    due: async (now: Date) => rows.filter((row) => row.status === "PENDING" && row.dueAt <= now),
    markSent: async (id: string) => {
      sent.push(id);
      const row = rows.find((item) => item.id === id);
      if (row) row.status = "SENT";
    },
    cancel: async (conversationId: string) => {
      cancelled.push(conversationId);
      for (const row of rows) {
        if (row.conversationId === conversationId && row.status === "PENDING") row.status = "CANCELLED";
      }
    }
  } as unknown as ReminderRepository;
  return { repo, sent, cancelled };
}

function makeConversation(overrides: Partial<Conversation> = {}): Conversation {
  const now = new Date("2026-12-22T09:00:00.000Z");
  return {
    id: "conv-1",
    awb: "DLV123",
    brand: "Wakefit",
    productName: "Pillow",
    attemptedAt: now,
    reason: "CUSTOMER_NOT_REACHABLE",
    state: "OPEN",
    language: "en",
    customerCity: "Mumbai",
    pendingOutcome: null,
    reattemptDraft: null,
    addressDraft: null,
    encryptedTmsKey: "sealed",
    optedOutAt: null,
    owner: "AUTOMATION",
    createdAt: now,
    updatedAt: now,
    ...overrides
  };
}

describe("reminder worker", () => {
  it("sends one reminder and moves an unanswered conversation to HUMAN_QUEUE", async () => {
    const conversations = new InMemoryConversationRepository();
    const conv = makeConversation();
    const opening: Message = { id: "m-1", conversationId: conv.id, direction: "OUTBOUND", text: "Hi", createdAt: conv.createdAt };
    await conversations.create(conv, opening);

    const dueAt = new Date("2026-12-23T09:00:00.000Z");
    const reminders = createFakeReminders([{ id: "rem-1", conversationId: conv.id, dueAt, status: "PENDING" }]);
    const worker = new ReminderWorker(reminders.repo, conversations, () => new Date("2026-12-23T09:05:00.000Z"));

    const count = await worker.runOnce();
    expect(count).toBe(1);
    expect(reminders.sent).toEqual(["rem-1"]);
    const updated = await conversations.get(conv.id);
    expect(updated?.state).toBe("HUMAN_QUEUE");
    expect((await conversations.listMessages(conv.id))).toHaveLength(2);
    expect(await worker.runOnce()).toBe(0);
  });

  it("cancels the reminder instead of sending when the customer already replied", async () => {
    const conversations = new InMemoryConversationRepository();
    const conv = makeConversation();
    await conversations.create(conv, { id: "m-1", conversationId: conv.id, direction: "OUTBOUND", text: "Hi", createdAt: conv.createdAt });
    await conversations.addMessage({ id: "m-2", conversationId: conv.id, direction: "INBOUND", text: "Tomorrow", createdAt: conv.createdAt });

    const reminders = createFakeReminders([{ id: "rem-2", conversationId: conv.id, dueAt: new Date("2026-12-22T10:00:00.000Z"), status: "PENDING" }]);
    const worker = new ReminderWorker(reminders.repo, conversations, () => new Date("2026-12-23T09:05:00.000Z"));

    expect(await worker.runOnce()).toBe(0);
    expect(reminders.cancelled).toEqual([conv.id]);
    expect(reminders.sent).toEqual([]);
  });
});
