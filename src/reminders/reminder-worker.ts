import { randomUUID } from "node:crypto";
import { messageFor } from "../conversations/copy.js";
import type { ConversationRepository } from "../conversations/repository.js";
import type { Message } from "../conversations/types.js";
import { ReminderRepository } from "./reminder-repository.js";

const remindableStates = new Set(["OPEN", "COLLECTING_REATTEMPT", "COLLECTING_ADDRESS", "AWAITING_CONFIRMATION"]);

export class ReminderWorker {
  constructor(private readonly reminders: ReminderRepository, private readonly conversations: ConversationRepository, private readonly now: () => Date = () => new Date()) {}

  async runOnce(): Promise<number> {
    let sent = 0;
    for (const reminder of await this.reminders.due(this.now())) {
      const conversation = await this.conversations.get(reminder.conversationId);
      const messages = await this.conversations.listMessages(reminder.conversationId);
      const hasCustomerReply = messages.some((message) => message.direction === "INBOUND");
      if (!conversation || hasCustomerReply || conversation.owner === "HUMAN" || !remindableStates.has(conversation.state)) {
        await this.reminders.cancel(reminder.conversationId);
        continue;
      }
      const now = this.now();
      const message: Message = {
        id: randomUUID(), conversationId: conversation.id, direction: "OUTBOUND",
        text: messageFor(conversation.language, "reminder"), createdAt: now
      };
      await this.conversations.addMessage(message);
      conversation.state = "HUMAN_QUEUE";
      conversation.updatedAt = now;
      await this.conversations.save(conversation);
      await this.reminders.markSent(reminder.id);
      sent += 1;
    }
    return sent;
  }
}
