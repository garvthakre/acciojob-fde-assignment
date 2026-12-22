import Fastify from "fastify";
import { z } from "zod";
import { createDatabase } from "./db/client.js";
import { EvaluationService } from "./eval/evaluation-service.js";
import { createIntentExtractor } from "./ai/intent-extractor.js";
import { customerChatPage } from "./web/customer-chat-page.js";

type AppOptions = { databaseUrl: string; tmsBaseUrl: string; encryptionKey: string; llmProvider?: "disabled" | "groq"; groqApiKey?: string; groqModel?: string };

const createConversationBody = z.object({ awb: z.string().min(1), tms_api_key: z.string().min(1) });
const sendMessageBody = z.object({ text: z.string().min(1).max(4_000) });
const conversationParams = z.object({ id: z.string().uuid() });

export function createApp(options: AppOptions) {
  const app = Fastify({ logger: { redact: ["req.headers.authorization", "req.body.tms_api_key"] } });
  const database = createDatabase(options.databaseUrl);
  const evaluation = new EvaluationService(database, options.tmsBaseUrl, options.encryptionKey, createIntentExtractor({
    NODE_ENV: "production", PORT: 3000, DATABASE_URL: options.databaseUrl, TMS_BASE_URL: options.tmsBaseUrl,
    ACTION_ENCRYPTION_KEY: options.encryptionKey, LLM_PROVIDER: options.llmProvider ?? "disabled",
    GROQ_API_KEY: options.groqApiKey, GROQ_MODEL: options.groqModel ?? "qwen/qwen3.8-27b"
  }));
  const reminderTimer = setInterval(() => {
    void evaluation.runReminders().catch((error: unknown) => app.log.error(error, "Reminder worker failed"));
  }, 60_000);

  app.addHook("onClose", async () => {
    clearInterval(reminderTimer);
    await database.pool.end();
  });
  app.get("/health", async () => ({ status: "ok" }));
  app.get("/chat/:id", async (request, reply) => {
    const params = conversationParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid conversation ID" });
    return reply.type("text/html").send(customerChatPage(params.data.id));
  });

  app.get("/api/conversations/:id/messages", async (request, reply) => {
    const params = conversationParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid conversation ID" });
    try {
      const messages = await evaluation.messages(params.data.id);
      return { messages: messages.map((message) => ({ direction: message.direction, text: message.text })) };
    } catch (error) {
      return reply.code(404).send({ error: error instanceof Error ? error.message : "Conversation not found" });
    }
  });

  app.post("/api/eval/conversations", async (request, reply) => {
    const parsed = createConversationBody.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid request body" });
    try {
      const result = await evaluation.start(parsed.data.awb, parsed.data.tms_api_key);
      return { conversation_id: result.conversation.id, messages: result.messages.map((message) => ({ text: message.text })) };
    } catch (error) {
      return reply.code(422).send({ error: error instanceof Error ? error.message : "Unable to start conversation" });
    }
  });

  app.post("/api/eval/conversations/:id/messages", async (request, reply) => {
    const params = conversationParams.safeParse(request.params);
    const body = sendMessageBody.safeParse(request.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: "Invalid request" });
    try {
      const messages = await evaluation.receive(params.data.id, body.data.text);
      return { messages: messages.map((message) => ({ text: message.text })) };
    } catch (error) {
      return reply.code(422).send({ error: error instanceof Error ? error.message : "Unable to process message" });
    }
  });
  return app;
}
