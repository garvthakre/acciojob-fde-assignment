import { loadEnvironment } from "./config/env.js";
import { createApp } from "./app.js";

const environment = loadEnvironment();
const app = createApp({
  databaseUrl: environment.DATABASE_URL,
  tmsBaseUrl: environment.TMS_BASE_URL,
  encryptionKey: environment.ACTION_ENCRYPTION_KEY,
  llmProvider: environment.LLM_PROVIDER,
  groqApiKey: environment.GROQ_API_KEY,
  groqModel: environment.GROQ_MODEL
});

await app.listen({ host: "0.0.0.0", port: environment.PORT });
