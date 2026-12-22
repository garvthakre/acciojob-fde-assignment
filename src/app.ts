import Fastify from "fastify";
import { z } from "zod";
import { createDatabase } from "./db/client.js";
import { EvaluationService } from "./eval/evaluation-service.js";
import { createIntentExtractor } from "./ai/intent-extractor.js";
import { NdrIngestionService } from "./ingestion/ndr-ingestion-service.js";
import { NdrInboxRepository } from "./ingestion/ndr-inbox-repository.js";
import { TmsClient } from "./tms/tms-client.js";
import { customerChatPage } from "./web/customer-chat-page.js";
import { opsConsolePage } from "./web/ops-console-page.js";
import { OpsService } from "./ops/ops-service.js";

type AppOptions = {
  databaseUrl: string; tmsBaseUrl: string; encryptionKey: string; llmProvider?: "disabled" | "groq"; groqApiKey?: string; groqModel?: string;
  syncApiKey?: string; webhookSecret?: string; pollIntervalMs?: number;
};

const createConversationBody = z.object({ awb: z.string().min(1), tms_api_key: z.string().min(1) });
const sendMessageBody = z.object({ text: z.string().min(1).max(4_000) });
const conversationParams = z.object({ id: z.string().uuid() });
const opsFilters = z.object({ status: z.string().optional(), owner: z.string().optional(), reason: z.string().optional() });

export function createApp(options: AppOptions) {
  const app = Fastify({ logger: { redact: ["req.headers.authorization", "req.body.tms_api_key", "req.body.text"] } });
  const database = createDatabase(options.databaseUrl);
  const evaluation = new EvaluationService(database, options.tmsBaseUrl, options.encryptionKey, createIntentExtractor({
    NODE_ENV: "production", PORT: 3000, DATABASE_URL: options.databaseUrl, TMS_BASE_URL: options.tmsBaseUrl,
    ACTION_ENCRYPTION_KEY: options.encryptionKey, LLM_PROVIDER: options.llmProvider ?? "disabled",
    GROQ_API_KEY: options.groqApiKey, GROQ_MODEL: options.groqModel ?? "qwen/qwen3.8-27b",
    TMS_SYNC_API_KEY: options.syncApiKey, TMS_WEBHOOK_SECRET: options.webhookSecret, NDR_POLL_INTERVAL_MS: options.pollIntervalMs ?? 120_000
  }));
  const ingestion = new NdrIngestionService(
    new NdrInboxRepository(database.db),
    options.syncApiKey ? new TmsClient({ baseUrl: options.tmsBaseUrl, apiKey: options.syncApiKey }) : undefined
  );
  const ops = new OpsService(database.db);
  const reminderTimer = setInterval(() => {
    void evaluation.runReminders().catch((error: unknown) => app.log.error(error, "Reminder worker failed"));
  }, 60_000);
  const pollTimer = options.syncApiKey ? setInterval(() => {
    void ingestion.reconcileOpenNdrs().catch((error: unknown) => app.log.error(error, "NDR poll reconciliation failed"));
  }, options.pollIntervalMs ?? 120_000) : undefined;

  app.addHook("onClose", async () => {
    clearInterval(reminderTimer);
    if (pollTimer) clearInterval(pollTimer);
    await database.pool.end();
  });
  app.get("/health", async () => ({ status: "ok" }));
  app.get("/ops", async (_request, reply) => reply.type("text/html").send(opsConsolePage()));
  app.get("/api/ops/cases", async (request, reply) => {
    const filters = opsFilters.safeParse(request.query);
    if (!filters.success) return reply.code(400).send({ error: "Invalid filters" });
    return { cases: await ops.listCases(filters.data) };
  });
  app.get("/api/ops/cases/:id", async (request, reply) => {
    const params = conversationParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid case ID" });
    const result = await ops.getCase(params.data.id);
    return result ? result : reply.code(404).send({ error: "Case not found" });
  });
  app.post("/api/ops/cases/:id/takeover", async (request, reply) => {
    const params = conversationParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid case ID" });
    const result = await ops.takeOver(params.data.id);
    return result ? result : reply.code(404).send({ error: "Case not found" });
  });
  app.get("/api/ops/metrics", async () => ops.metrics());
  app.post("/api/tms/webhooks/ndr-created", async (request, reply) => {
    if (options.webhookSecret && request.headers["x-tms-webhook-secret"] !== options.webhookSecret) {
      return reply.code(401).send({ error: "Invalid webhook credential" });
    }
    const event = request.body as Parameters<NdrIngestionService["receiveWebhook"]>[0];
    try {
      await ingestion.receiveWebhook(event);
      return reply.code(202).send({ accepted: true });
    } catch {
      return reply.code(400).send({ error: "Invalid NDR webhook payload" });
    }
  });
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
