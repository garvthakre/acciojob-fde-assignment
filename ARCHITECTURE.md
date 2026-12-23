# Architecture

## Purpose

Dellivery NDR Rescue converts a failed-delivery conversation into one safe, auditable TMS outcome: re-attempt, address update, prepaid switch, RTO, opt-out, or human handoff.

## Core principle

The backend owns state, policy, confirmation, and all TMS side effects. An LLM (Groq via an OpenAI-compatible provider boundary) may detect language, extract advisory intent/fields from redacted context, and phrase replies from approved facts — it cannot write to TMS, override safety rules, or promise discounts/refunds/free delivery.

## Components

- **Customer chat UI (`/chat/:id`):** Inline HTML WhatsApp-style browser chat served by Fastify, bound to an opaque conversation UUID (never exposes tenant TMS keys).
- **Telegram channel adapter (`POST /api/channels/telegram/webhook`):** Optional thin adapter (`TELEGRAM_BOT_TOKEN` + `TELEGRAM_WEBHOOK_SECRET`) backed by `telegram_chat_links`. Reuses `EvaluationService.start()` / `receive()` directly (zero duplicate policy logic), supports `/demo` (gated by `TELEGRAM_ENABLE_DEMO=true`), `/start <AWB>`, `/status`, `/reset`, and `/help`, and relays human replies sent from `/ops`.
- **Ops console UI (`/ops`):** Inline HTML responsive case list, filters (status, owner, reason), conversation viewer, TMS action ledger, timeline, human takeover, and derived metrics. All dynamic values are HTML-escaped. *(React migration is deferred beyond v1.)*
- **Node/TypeScript Fastify API:** Evaluation endpoints (`/api/eval/*`), customer read endpoint, ops API (`/api/ops/*`), webhook receiver (`/api/tms/webhooks/ndr-created`), policy checks, and conversation orchestrator.
- **In-process background workers (non-overlapping):**
  - **Reminder worker (60s):** Sends at most one reminder at 24h on unanswered conversations, then moves the conversation to `HUMAN_QUEUE`.
  - **Ambiguous-write recovery worker (60s):** Reconciles `UNKNOWN` actions oldest-first with per-action error isolation against the verified live TMS shipment contract using a background-priority client.
  - **NDR poll reconciliation (startup + `NDR_POLL_INTERVAL_MS`):** Polls `GET /v1/ndr` when `TMS_SYNC_API_KEY` is configured and optionally auto-registers the webhook when `PUBLIC_BASE_URL` is set.
- **PostgreSQL (Drizzle ORM):** Stores `conversations`, `messages`, `reminders`, `delivery_actions` (unique `idempotency_key`), `shipment_timeline_events`, and PII-minimized `ndr_inbox`.
- **TMS client:** Authenticated, paginated, retry/backoff-enabled (`Retry-After` on `429`), idempotent external client using a shared in-process `PerKeyRateLimiter` (30 req/min/key total; background traffic capped at 20 req/min to reserve 10 req/min for interactive writes).

## Safe action lifecycle

```text
OPEN / COLLECTING_REATTEMPT / COLLECTING_ADDRESS
                 ↓
       AWAITING_CONFIRMATION (explicit Yes / No)
                 ↓
        PENDING_WRITE (persisted before HTTP call)
           ↙           ↘
      SUCCEEDED      UNKNOWN (timeout / 5xx / network loss)
                         ↓
       recovery worker reads GET /v1/shipments/{awb}
         ├─ matches live event/state → SUCCEEDED + RESOLVED
         └─ no matching evidence → retry with SAME Idempotency-Key
```

Every mutation receives a persistent SHA-256 idempotency key derived from action version, AWB, action type, and recursively sorted canonical JSON payload.

### Verified live TMS timeline events (`https://d2fx6o52qv8n2b.cloudfront.net`)

- `REATEMPT` → `event: "REATTEMPT_SCHEDULED"`, `at`, `detail` + `next_attempt: { date, slot }`
- `ADDRESS_UPDATE` → `event: "ADDRESS_UPDATED"`, `at`, `detail` + `address`
- `PREPAID` → `event: "PAYMENT_LINK_SENT"`, `at`, `detail` + `payment_mode: "PREPAID_PENDING"`
- `RTO` → `event: "RTO_CONFIRMED"`, `at`, `detail` + `status: "RTO_CONFIRMED"`
- `OPT_OUT` → `event: "CUSTOMER_OPTED_OUT"`, `at`, `detail` + `opted_out: true`

## Security and privacy

- TMS keys are AES-256-GCM encrypted at rest and scoped to the conversation; `loadEnvironment()` enforces a 32-byte key and rejects the all-zero placeholder in production.
- `/ops` and `/api/ops/*` require `OPS_AUTH_TOKEN` in production (Bearer or HTTP Basic, constant-time verified; fail closed with `503` if unset) and explicitly project safe fields only — `encryptedTmsKey`, `addressDraft`, `pendingOutcome`, `canonicalPayload`, and raw `tmsResponse` are never returned.
- Webhooks require `TMS_WEBHOOK_SECRET` in production (constant-time verified; fail closed with `503` if unset).
- Every HTTP response carries security headers (`nosniff`, `DENY`, `no-referrer`, `Permissions-Policy`, CSP), Fastify `bodyLimit` is capped at `65_536` bytes, public/ops/webhook routes have in-process per-IP rate limiting, and the Docker runtime runs as non-root `USER node`.
- Request logs redact `authorization`, `cookie`, `x-tms-webhook-secret`, `tms_api_key`, `text`, `customer`, and `address`. Unexpected errors return generic messages to clients while logging details server-side.
- LLM prompts redact formatted Indian phones, emails, and pincodes, omit address-like text (including Indian locality keywords and across the 4-turn sanitized history and `facts`), and never receive TMS keys or raw shipment objects.
- `STOP` is handled deterministically before model invocation, immediately marks `OPTED_OUT`, calls TMS opt-out, logs `OPT_OUT_SYNC_PENDING`/`OPT_OUT_SYNC_FAILED` if incomplete, and blocks all future automation.
- Backend policy blocks refund, discount, free-delivery, cashback, and compensation promises both on inbound detection and via deterministic post-generation filtering of LLM-composed replies.

## External contracts

The mandatory evaluator calls:

- `POST /api/eval/conversations` with `awb` and `tms_api_key`.
- `POST /api/eval/conversations/:id/messages` with one customer `text` message.

The second endpoint completes any confirmed write-back before returning its messages.

## Operational deployment constraint

Because the background workers and `sharedTmsRateLimiter` run in-process, deploy as a **single container instance** until timers and rate limiting are moved to a shared external coordinator/queue.
