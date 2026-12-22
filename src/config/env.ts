import "dotenv/config";
import { z } from "zod";

const environmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  TMS_BASE_URL: z.string().url(),
  ACTION_ENCRYPTION_KEY: z.string().min(32),
  LLM_PROVIDER: z.enum(["disabled", "groq"]).default("disabled"),
  GROQ_API_KEY: z.string().min(1).optional(),
  GROQ_MODEL: z.string().min(1).default("qwen/qwen3.8-27b"),
  TMS_SYNC_API_KEY: z.string().min(1).optional(),
  TMS_WEBHOOK_SECRET: z.string().min(16).optional(),
  NDR_POLL_INTERVAL_MS: z.coerce.number().int().min(60_000).default(120_000)
});

export type Environment = z.infer<typeof environmentSchema>;

export function loadEnvironment(input = process.env): Environment {
  return environmentSchema.parse(input);
}
