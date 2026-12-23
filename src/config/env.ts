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
  OPS_AUTH_TOKEN: z.string().min(16).optional(),
  TELEGRAM_BOT_TOKEN: z.string().min(10).optional(),
  TELEGRAM_WEBHOOK_SECRET: z.string().min(16).optional(),
  TELEGRAM_ENABLE_DEMO: z.preprocess((value) => {
    if (value === undefined || value === "") return false;
    if (typeof value === "boolean") return value;
    return String(value).toLowerCase() === "true";
  }, z.boolean()).default(false),
  PUBLIC_BASE_URL: z.string().url().optional(),
  NDR_POLL_INTERVAL_MS: z.coerce.number().int().min(60_000).default(120_000),
  AUTOMATION_CASE_COST_INR: z.coerce.number().min(0).default(1.5)
}).superRefine((env, context) => {
  const decodedKey = Buffer.from(env.ACTION_ENCRYPTION_KEY, "base64");
  if (decodedKey.length !== 32) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["ACTION_ENCRYPTION_KEY"],
      message: "ACTION_ENCRYPTION_KEY must decode to exactly 32 bytes"
    });
    return;
  }
  if (env.NODE_ENV === "production" && decodedKey.every((byte) => byte === 0)) {
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["ACTION_ENCRYPTION_KEY"],
      message: "ACTION_ENCRYPTION_KEY must not be the placeholder all-zero key in production"
    });
  }
});

export type Environment = z.infer<typeof environmentSchema>;

export function loadEnvironment(input = process.env): Environment {
  return environmentSchema.parse(input);
}
