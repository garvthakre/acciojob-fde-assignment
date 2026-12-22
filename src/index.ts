import { loadEnvironment } from "./config/env.js";
import { createApp } from "./app.js";

const environment = loadEnvironment();
const app = createApp({ databaseUrl: environment.DATABASE_URL, tmsBaseUrl: environment.TMS_BASE_URL, encryptionKey: environment.ACTION_ENCRYPTION_KEY });

await app.listen({ host: "0.0.0.0", port: environment.PORT });
