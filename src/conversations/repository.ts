import type { Conversation, Message } from "./types.js";

export interface ConversationRepository {
  create(conversation: Conversation, firstMessage: Message): Promise<void>;
  get(id: string): Promise<Conversation | null>;
  save(conversation: Conversation): Promise<void>;
  addMessage(message: Message): Promise<void>;
  listMessages(conversationId: string): Promise<Message[]>;
}

/** Temporary adapter for evaluator and unit-test wiring; replace with the PostgreSQL adapter before deployment. */
export class InMemoryConversationRepository implements ConversationRepository {
  private readonly conversations = new Map<string, Conversation>();
  private readonly messages = new Map<string, Message[]>();

  async create(conversation: Conversation, firstMessage: Message): Promise<void> {
    this.conversations.set(conversation.id, { ...conversation });
    this.messages.set(conversation.id, [{ ...firstMessage }]);
  }

  async get(id: string): Promise<Conversation | null> {
    const conversation = this.conversations.get(id);
    return conversation ? { ...conversation } : null;
  }

  async save(conversation: Conversation): Promise<void> {
    this.conversations.set(conversation.id, { ...conversation, updatedAt: new Date() });
  }

  async addMessage(message: Message): Promise<void> {
    this.messages.set(message.conversationId, [...(this.messages.get(message.conversationId) ?? []), { ...message }]);
  }

  async listMessages(conversationId: string): Promise<Message[]> {
    return [...(this.messages.get(conversationId) ?? [])];
  }
}
