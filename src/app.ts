import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import formbody from "@fastify/formbody";
import twilio from "twilio";
import { z } from "zod";
import { createDatabase } from "./db/client.js";
import { EvaluationService } from "./eval/evaluation-service.js";
import { createIntentExtractor } from "./ai/intent-extractor.js";
import { TelegramBotService, telegramUpdateSchema } from "./channels/telegram-bot-service.js";
import { TelegramClient } from "./channels/telegram-client.js";
import { DrizzleTelegramLinkRepository } from "./channels/telegram-link-repository.js";
import { TwilioDemoService } from "./channels/twilio-demo-service.js";
import { DrizzleTwilioDemoLinkRepository } from "./channels/twilio-demo-link-repository.js";
import { validateTwilioWebhook } from "./channels/twilio-messaging.js";
import { NdrIngestionService } from "./ingestion/ndr-ingestion-service.js";
import { NdrInboxRepository } from "./ingestion/ndr-inbox-repository.js";
import { InMemoryIpRateLimiter, securityHeaders, verifyOpsAuth, verifyWebhookSecret } from "./security/http-security.js";
import { TmsClient } from "./tms/tms-client.js";
import { customerChatPage } from "./web/customer-chat-page.js";
import { opsConsolePage } from "./web/ops-console-page.js";
import { OpsService } from "./ops/ops-service.js";

type AppOptions = {
  nodeEnv?: "development" | "test" | "production";
  databaseUrl: string; tmsBaseUrl: string; encryptionKey: string; llmProvider?: "disabled" | "groq"; groqApiKey?: string; groqModel?: string;
  syncApiKey?: string; webhookSecret?: string; opsAuthToken?: string;
  telegramBotToken?: string; telegramWebhookSecret?: string; telegramEnableDemo?: boolean;
  twilioDemoEnabled?: boolean; twilioAuthToken?: string; twilioTestRecipient?: string; twilioSenderAddress?: string;
  publicBaseUrl?: string; pollIntervalMs?: number;
  automationCaseCostInr?: number;
};

const createConversationBody = z.object({ awb: z.string().min(1), tms_api_key: z.string().min(1) });
const sendMessageBody = z.object({ text: z.string().min(1).max(4_000) });
const conversationParams = z.object({ id: z.string().uuid() });
const awbParams = z.object({ awb: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/) });
const opsResolveBody = z.object({ resolution: z.enum(["RESOLVED", "CLOSED_POLITELY"]).default("RESOLVED") });
const opsFilters = z.object({ status: z.string().optional(), owner: z.string().optional(), reason: z.string().optional(), search: z.string().max(64).optional() });
const safeStartErrors = new Set(["No NDR found for AWB", "Unsupported NDR reason"]);
const safeMessageErrors = new Set(["Conversation not found"]);

export function createApp(options: AppOptions) {
  const nodeEnv = options.nodeEnv ?? "development";
  const app = Fastify({
    bodyLimit: 65_536,
    logger: {
      redact: [
        "req.headers.authorization",
        "req.headers.cookie",
        'req.headers["x-tms-webhook-secret"]',
        'req.headers["x-telegram-bot-api-secret-token"]',
        "req.body.tms_api_key",
        "req.body.text",
        "req.body.customer",
        "req.body.address",
        "req.body.From",
        "req.body.To",
        "req.body.Body"
      ]
    }
  });
  app.register(formbody);
  const database = createDatabase(options.databaseUrl);
  const evaluation = new EvaluationService(database, options.tmsBaseUrl, options.encryptionKey, createIntentExtractor({
    NODE_ENV: nodeEnv, PORT: 3000, DATABASE_URL: options.databaseUrl, TMS_BASE_URL: options.tmsBaseUrl,
    ACTION_ENCRYPTION_KEY: options.encryptionKey, LLM_PROVIDER: options.llmProvider ?? "disabled",
    GROQ_API_KEY: options.groqApiKey, GROQ_MODEL: options.groqModel ?? "qwen/qwen3.8-27b",
    TMS_SYNC_API_KEY: options.syncApiKey, TMS_WEBHOOK_SECRET: options.webhookSecret, OPS_AUTH_TOKEN: options.opsAuthToken,
    TELEGRAM_BOT_TOKEN: options.telegramBotToken, TELEGRAM_WEBHOOK_SECRET: options.telegramWebhookSecret,
    TELEGRAM_ENABLE_DEMO: options.telegramEnableDemo ?? false,
    TWILIO_DEMO_ENABLED: options.twilioDemoEnabled ?? false, TWILIO_AUTH_TOKEN: options.twilioAuthToken,
    TWILIO_TEST_RECIPIENT: options.twilioTestRecipient, TWILIO_SENDER_ADDRESS: options.twilioSenderAddress,
    PUBLIC_BASE_URL: options.publicBaseUrl, NDR_POLL_INTERVAL_MS: options.pollIntervalMs ?? 120_000,
    AUTOMATION_CASE_COST_INR: options.automationCaseCostInr ?? 1.5
  }));
  const publicLimiter = new InMemoryIpRateLimiter(120, 60_000);
  const webhookLimiter = new InMemoryIpRateLimiter(60, 60_000);
  const opsLimiter = new InMemoryIpRateLimiter(120, 60_000);
  const telegramLimiter = new InMemoryIpRateLimiter(120, 60_000);

  const checkRateLimit = (request: FastifyRequest, reply: FastifyReply, limiter: InMemoryIpRateLimiter): boolean => {
    const result = limiter.allow(request.ip || "unknown");
    if (!result.allowed) {
      reply.header("Retry-After", String(result.retryAfterSeconds)).code(429).send({ error: "Too many requests" });
      return false;
    }
    return true;
  };

  const requireOpsAccess = (request: FastifyRequest, reply: FastifyReply): boolean => {
    if (!checkRateLimit(request, reply, opsLimiter)) return false;
    if (options.opsAuthToken) {
      if (!verifyOpsAuth(request.headers.authorization, options.opsAuthToken)) {
        reply.header("WWW-Authenticate", 'Basic realm="Dellivery Ops"').code(401).send({ error: "Authentication required" });
        return false;
      }
      return true;
    }
    if (nodeEnv === "production") {
      reply.code(503).send({ error: "Ops authentication is not configured" });
      return false;
    }
    return true;
  };

  app.addHook("onSend", async (_request, reply, payload) => {
    for (const [header, value] of Object.entries(securityHeaders)) reply.header(header, value);
    return payload;
  });
  const syncClient = options.syncApiKey
    ? new TmsClient({ baseUrl: options.tmsBaseUrl, apiKey: options.syncApiKey, defaultPriority: "background" })
    : undefined;
  const ingestion = new NdrIngestionService(new NdrInboxRepository(database.db), syncClient);
  const ops = new OpsService(database.db, options.automationCaseCostInr ?? 1.5);
  const telegramClient = options.telegramBotToken ? new TelegramClient(options.telegramBotToken) : undefined;
  const telegramBot = telegramClient
    ? new TelegramBotService(new DrizzleTelegramLinkRepository(database.db), evaluation, telegramClient, {
        tmsBaseUrl: options.tmsBaseUrl,
        syncApiKey: options.syncApiKey,
        enableDemo: options.telegramEnableDemo ?? false
      })
    : undefined;
  const twilioDemo = options.twilioDemoEnabled && options.twilioAuthToken &&
    options.twilioTestRecipient && options.twilioSenderAddress
    ? new TwilioDemoService(
        new DrizzleTwilioDemoLinkRepository(database.db),
        evaluation,
        {
          tmsBaseUrl: options.tmsBaseUrl,
          authToken: options.twilioAuthToken,
          testRecipient: options.twilioTestRecipient,
          expectedFrom: options.twilioSenderAddress
        }
      )
    : undefined;

  const runNonOverlapping = (name: string, task: () => Promise<unknown>) => {
    let running = false;
    return () => {
      if (running) return;
      running = true;
      void task()
        .catch((error: unknown) => app.log.error(error, `${name} failed`))
        .finally(() => { running = false; });
    };
  };

  const runReminders = runNonOverlapping("Reminder worker", () => evaluation.runReminders());
  const runRecovery = runNonOverlapping("Ambiguous action recovery worker", () => evaluation.reconcileUnknownActions());
  const runPoll = runNonOverlapping("NDR poll reconciliation", () => ingestion.reconcileOpenNdrs());

  const reminderTimer = setInterval(runReminders, 60_000);
  const recoveryTimer = setInterval(runRecovery, 60_000);
  const pollTimer = syncClient ? setInterval(runPoll, options.pollIntervalMs ?? 120_000) : undefined;

  if (syncClient) {
    runPoll();
    if (options.publicBaseUrl) {
      const webhookUrl = new URL("/api/tms/webhooks/ndr-created", options.publicBaseUrl).toString();
      void syncClient.registerWebhook(webhookUrl).catch((error: unknown) => {
        app.log.warn(error, "TMS webhook auto-registration failed; polling reconciliation remains active");
      });
    }
  }
  if (telegramClient && options.telegramWebhookSecret && options.publicBaseUrl) {
    const telegramWebhookUrl = new URL("/api/channels/telegram/webhook", options.publicBaseUrl).toString();
    void telegramClient.setWebhook(telegramWebhookUrl, options.telegramWebhookSecret).catch((error: unknown) => {
      app.log.warn(error, "Telegram webhook auto-registration failed");
    });
  }

  app.addHook("onClose", async () => {
    clearInterval(reminderTimer);
    clearInterval(recoveryTimer);
    if (pollTimer) clearInterval(pollTimer);
    await database.pool.end();
  });
  app.get("/health", async () => ({ status: "ok" }));
  app.get("/ready", async (_request, reply) => {
    try {
      await database.pool.query("SELECT 1");
      return { status: "ready" };
    } catch (error) {
      app.log.warn(error, "Readiness check failed: database unavailable");
      return reply.code(503).send({ status: "not_ready", error: "Database unavailable" });
    }
  });
  app.get("/ops", async (request, reply) => {
    if (!requireOpsAccess(request, reply)) return;
    return reply.type("text/html").send(opsConsolePage());
  });
  app.get("/api/ops/cases", async (request, reply) => {
    if (!requireOpsAccess(request, reply)) return;
    const filters = opsFilters.safeParse(request.query);
    if (!filters.success) return reply.code(400).send({ error: "Invalid filters" });
    return { cases: await ops.listCases(filters.data), syncEnabled: Boolean(options.syncApiKey) };
  });
  app.get("/api/ops/cases/:id", async (request, reply) => {
    if (!requireOpsAccess(request, reply)) return;
    const params = conversationParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid case ID" });
    const result = await ops.getCase(params.data.id);
    return result ? result : reply.code(404).send({ error: "Case not found" });
  });
  app.post("/api/ops/cases/:id/takeover", async (request, reply) => {
    if (!requireOpsAccess(request, reply)) return;
    const params = conversationParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid case ID" });
    const result = await ops.takeOver(params.data.id);
    if (result.outcome === "not_found") return reply.code(404).send({ error: "Case not found" });
    if (result.outcome === "conflict") return reply.code(409).send({ error: result.error });
    return result.data;
  });
  app.post("/api/ops/cases/:id/messages", async (request, reply) => {
    if (!requireOpsAccess(request, reply)) return;
    const params = conversationParams.safeParse(request.params);
    const body = sendMessageBody.safeParse(request.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: "Invalid request" });
    const result = await ops.sendAgentMessage(params.data.id, body.data.text);
    if (result.outcome === "not_found") return reply.code(404).send({ error: "Case not found" });
    if (result.outcome === "conflict") return reply.code(409).send({ error: result.error });
    if (telegramBot) {
      try {
        await telegramBot.relayAgentReply(params.data.id, body.data.text);
      } catch (error) {
        request.log.warn(error, "Failed to relay human agent reply to Telegram");
      }
    }
    return result.data;
  });
  app.post("/api/ops/cases/:id/resolve", async (request, reply) => {
    if (!requireOpsAccess(request, reply)) return;
    const params = conversationParams.safeParse(request.params);
    const body = opsResolveBody.safeParse(request.body ?? {});
    if (!params.success || !body.success) return reply.code(400).send({ error: "Invalid request" });
    const result = await ops.resolveCase(params.data.id, body.data.resolution);
    if (result.outcome === "not_found") return reply.code(404).send({ error: "Case not found" });
    if (result.outcome === "conflict") return reply.code(409).send({ error: result.error });
    return result.data;
  });
  app.post("/api/ops/inbox/:awb/start", async (request, reply) => {
    if (!requireOpsAccess(request, reply)) return;
    if (!options.syncApiKey) return reply.code(503).send({ error: "TMS_SYNC_API_KEY is not configured" });
    const params = awbParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid AWB" });
    const existingId = await ops.findConversationIdByAwb(params.data.awb);
    if (existingId) {
      return { conversation_id: existingId, chat_url: `/chat/${existingId}`, existing: true };
    }
    try {
      const started = await evaluation.start(params.data.awb, options.syncApiKey);
      return reply.code(201).send({ conversation_id: started.conversation.id, chat_url: `/chat/${started.conversation.id}`, existing: false });
    } catch (error) {
      const message = error instanceof Error && safeStartErrors.has(error.message)
        ? error.message
        : "Unable to start conversation";
      if (message === "Unable to start conversation") request.log.error(error, "Failed to start outreach from inbox");
      return reply.code(422).send({ error: message });
    }
  });
  app.get("/api/ops/metrics", async (request, reply) => {
    if (!requireOpsAccess(request, reply)) return;
    return { ...(await ops.metrics()), syncEnabled: Boolean(options.syncApiKey) };
  });
  app.post("/api/tms/webhooks/ndr-created", async (request, reply) => {
    if (!checkRateLimit(request, reply, webhookLimiter)) return;
    if (options.webhookSecret) {
      const provided = typeof request.headers["x-tms-webhook-secret"] === "string"
        ? request.headers["x-tms-webhook-secret"]
        : undefined;
      if (!verifyWebhookSecret(provided, options.webhookSecret)) {
        return reply.code(401).send({ error: "Invalid webhook credential" });
      }
    } else if (nodeEnv === "production") {
      return reply.code(503).send({ error: "Webhook authentication is not configured" });
    }
    const event = request.body as Parameters<NdrIngestionService["receiveWebhook"]>[0];
    try {
      await ingestion.receiveWebhook(event);
      return reply.code(202).send({ accepted: true });
    } catch {
      return reply.code(400).send({ error: "Invalid NDR webhook payload" });
    }
  });
  app.post("/api/channels/telegram/webhook", async (request, reply) => {
    if (!checkRateLimit(request, reply, telegramLimiter)) return;
    if (!telegramBot) {
      return reply.code(503).send({ error: "Telegram bot is not configured" });
    }
    if (options.telegramWebhookSecret) {
      const provided = typeof request.headers["x-telegram-bot-api-secret-token"] === "string"
        ? request.headers["x-telegram-bot-api-secret-token"]
        : undefined;
      if (!verifyWebhookSecret(provided, options.telegramWebhookSecret)) {
        return reply.code(401).send({ error: "Invalid webhook credential" });
      }
    } else if (nodeEnv === "production") {
      return reply.code(503).send({ error: "Telegram webhook authentication is not configured" });
    }
    const parsed = telegramUpdateSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid Telegram update payload" });
    try {
      await telegramBot.handleUpdate(parsed.data);
    } catch (error) {
      request.log.error(error, "Failed to process Telegram update");
    }
    return { ok: true };
  });
  app.post("/api/channels/twilio/webhook", async (request, reply) => {
    if (!checkRateLimit(request, reply, webhookLimiter)) return;
    if (!twilioDemo || !options.twilioAuthToken || !options.publicBaseUrl) {
      return reply.code(503).send({ error: "Twilio sandbox demo is not configured" });
    }

    const parameters = z.record(z.string(), z.union([z.string(), z.array(z.string())])).safeParse(request.body);
    if (!parameters.success) return reply.code(400).send({ error: "Invalid Twilio webhook payload" });
    const signature = typeof request.headers["x-twilio-signature"] === "string"
      ? request.headers["x-twilio-signature"]
      : undefined;
    const webhookUrl = new URL("/api/channels/twilio/webhook", options.publicBaseUrl).toString();
    if (!validateTwilioWebhook(options.twilioAuthToken, signature, webhookUrl, parameters.data)) {
      return reply.code(401).send({ error: "Invalid Twilio webhook signature" });
    }
    const parsed = z.object({
      From: z.string().min(1).max(64),
      To: z.string().min(1).max(64),
      Body: z.string().max(4_000)
    }).passthrough().safeParse(parameters.data);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid Twilio message payload" });

    const response = new twilio.twiml.MessagingResponse();
    try {
      const messages = await twilioDemo.handleInbound({
        from: parsed.data.From,
        to: parsed.data.To,
        body: parsed.data.Body
      });
      for (const message of messages) response.message(message);
    } catch (error) {
      request.log.error(error, "Failed to process Twilio sandbox message");
      response.message("The Dellivery sandbox demo could not process that message. Please try /demo again.");
    }
    return reply.type("text/xml; charset=utf-8").send(response.toString());
  });
  app.get("/chat/:id", async (request, reply) => {
    const params = conversationParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid conversation ID" });
    return reply.type("text/html").send(customerChatPage(params.data.id));
  });

  app.get("/api/conversations/:id/messages", async (request, reply) => {
    if (!checkRateLimit(request, reply, publicLimiter)) return;
    const params = conversationParams.safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: "Invalid conversation ID" });
    try {
      const messages = await evaluation.messages(params.data.id);
      return { messages: messages.map((message) => ({ direction: message.direction, text: message.text })) };
    } catch (error) {
      if (error instanceof Error && safeMessageErrors.has(error.message)) {
        return reply.code(404).send({ error: error.message });
      }
      request.log.error(error, "Failed to load conversation messages");
      return reply.code(500).send({ error: "Unable to load messages" });
    }
  });

  app.post("/api/eval/conversations", async (request, reply) => {
    if (!checkRateLimit(request, reply, publicLimiter)) return;
    const parsed = createConversationBody.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid request body" });
    try {
      const result = await evaluation.start(parsed.data.awb, parsed.data.tms_api_key);
      return { conversation_id: result.conversation.id, messages: result.messages.map((message) => ({ text: message.text })) };
    } catch (error) {
      const message = error instanceof Error && safeStartErrors.has(error.message)
        ? error.message
        : "Unable to start conversation";
      if (message === "Unable to start conversation") request.log.error(error, "Failed to start conversation");
      return reply.code(422).send({ error: message });
    }
  });

  app.post("/api/eval/conversations/:id/messages", async (request, reply) => {
    if (!checkRateLimit(request, reply, publicLimiter)) return;
    const params = conversationParams.safeParse(request.params);
    const body = sendMessageBody.safeParse(request.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: "Invalid request" });
    try {
      const messages = await evaluation.receive(params.data.id, body.data.text);
      return { messages: messages.map((message) => ({ text: message.text })) };
    } catch (error) {
      const message = error instanceof Error && safeMessageErrors.has(error.message)
        ? error.message
        : "Unable to process message";
      if (message === "Unable to process message") request.log.error(error, "Failed to process message");
      return reply.code(422).send({ error: message });
    }
  });
  return app;
}
