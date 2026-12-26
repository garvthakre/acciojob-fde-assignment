import "dotenv/config";
import { z } from "zod";

const emptyToUndefined = (value: unknown) => {
  if (typeof value === "string" && value.trim() === "") return undefined;
  return typeof value === "string" ? value.trim() : value;
};

const optionalString = (minLength: number) => z.preprocess(emptyToUndefined, z.string().min(minLength).optional());
const optionalUrl = z.preprocess(emptyToUndefined, z.string().url().optional());
const booleanFromString = (defaultValue: boolean) => z.preprocess((value) => {
  if (value === undefined || (typeof value === "string" && value.trim() === "")) return defaultValue;
  if (typeof value === "boolean") return value;
  return String(value).trim().toLowerCase() === "true";
}, z.boolean());

const environmentSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  TMS_BASE_URL: z.string().trim().url(),
  ACTION_ENCRYPTION_KEY: z.string().trim().min(32),
  LLM_PROVIDER: z.enum(["disabled", "groq"]).default("disabled"),
  GROQ_API_KEY: optionalString(1),
  GROQ_MODEL: z.string().trim().min(1).default("qwen/qwen3.8-27b"),
  TMS_SYNC_API_KEY: optionalString(1),
  TMS_WEBHOOK_SECRET: optionalString(16),
  OPS_AUTH_TOKEN: optionalString(16),
  TELEGRAM_BOT_TOKEN: optionalString(10),
  TELEGRAM_WEBHOOK_SECRET: optionalString(16),
  TELEGRAM_ENABLE_DEMO: booleanFromString(false).default(false),
  TWILIO_DEMO_ENABLED: booleanFromString(false).default(false),
  TWILIO_AUTH_TOKEN: optionalString(1),
  TWILIO_TEST_RECIPIENT: optionalString(1),
  TWILIO_SENDER_ADDRESS: optionalString(1),
  PUBLIC_BASE_URL: optionalUrl,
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

  if (env.TWILIO_DEMO_ENABLED) {
    if (!env.TWILIO_AUTH_TOKEN) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["TWILIO_AUTH_TOKEN"], message: "Required when TWILIO_DEMO_ENABLED=true" });
    }
    if (!env.TWILIO_TEST_RECIPIENT || !/^\+[1-9]\d{7,14}$/.test(env.TWILIO_TEST_RECIPIENT)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["TWILIO_TEST_RECIPIENT"], message: "Set a single test recipient in E.164 format, such as +14155550123" });
    }
    const sender = env.TWILIO_SENDER_ADDRESS;
    if (!sender || !/^(whatsapp:)?\+[1-9]\d{7,14}$/.test(sender)) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["TWILIO_SENDER_ADDRESS"], message: "Set the Twilio sender address in E.164 format, optionally prefixed with whatsapp:" });
    }
    if (!env.PUBLIC_BASE_URL || (env.NODE_ENV === "production" && new URL(env.PUBLIC_BASE_URL).protocol !== "https:")) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["PUBLIC_BASE_URL"], message: "A public HTTPS base URL is required for Twilio webhooks" });
    }
  }
});

export type Environment = z.infer<typeof environmentSchema>;

export function loadEnvironment(input = process.env): Environment {
  return environmentSchema.parse(input);
}
