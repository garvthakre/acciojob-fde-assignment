import { loadEnvironment } from "./config/env.js";
import { createApp } from "./app.js";

const environment = loadEnvironment();
const app = createApp({
  databaseUrl: environment.DATABASE_URL,
  tmsBaseUrl: environment.TMS_BASE_URL,
  encryptionKey: environment.ACTION_ENCRYPTION_KEY,
  llmProvider: environment.LLM_PROVIDER,
  groqApiKey: environment.GROQ_API_KEY,
  groqModel: environment.GROQ_MODEL,
  syncApiKey: environment.TMS_SYNC_API_KEY,
  webhookSecret: environment.TMS_WEBHOOK_SECRET,
  pollIntervalMs: environment.NDR_POLL_INTERVAL_MS
});

await app.listen({ host: "0.0.0.0", port: environment.PORT });
