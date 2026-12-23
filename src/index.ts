import { loadEnvironment } from "./config/env.js";
import { createApp } from "./app.js";

const environment = loadEnvironment();
const app = createApp({
  nodeEnv: environment.NODE_ENV,
  databaseUrl: environment.DATABASE_URL,
  tmsBaseUrl: environment.TMS_BASE_URL,
  encryptionKey: environment.ACTION_ENCRYPTION_KEY,
  llmProvider: environment.LLM_PROVIDER,
  groqApiKey: environment.GROQ_API_KEY,
  groqModel: environment.GROQ_MODEL,
  syncApiKey: environment.TMS_SYNC_API_KEY,
  webhookSecret: environment.TMS_WEBHOOK_SECRET,
  opsAuthToken: environment.OPS_AUTH_TOKEN,
  telegramBotToken: environment.TELEGRAM_BOT_TOKEN,
  telegramWebhookSecret: environment.TELEGRAM_WEBHOOK_SECRET,
  telegramEnableDemo: environment.TELEGRAM_ENABLE_DEMO,
  publicBaseUrl: environment.PUBLIC_BASE_URL,
  pollIntervalMs: environment.NDR_POLL_INTERVAL_MS,
  automationCaseCostInr: environment.AUTOMATION_CASE_COST_INR
});

await app.listen({ host: "0.0.0.0", port: environment.PORT });
