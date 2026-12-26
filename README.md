# Dellivery NDR Rescue

An AI-assisted, WhatsApp-style recovery flow for failed Dellivery deliveries (NDRs). It helps customers choose a valid re-attempt, correct an address, switch COD to prepaid, or confirm RTO — then safely writes the outcome to the TMS with durable idempotency and ambiguous-write recovery.

## Current status

Core backend, evaluator endpoints, multilingual conversation pipeline (deterministic guards + Groq extraction/composition), customer web chat (`/chat/:id`), ops console (`/ops`), NDR webhook/poll reconciliation, single-reminder worker, and ambiguous-write recovery worker are implemented. See [Day 6 hardening](docs/day-6-hardening.md) for the live TMS sandbox verification, latest fixes, and honest remaining production/deployment gaps.

- **Local pilot eval (`npm run eval:pilot`):**
  - Deterministic single-turn parser baseline: `289/300 (96.3%)`
  - Full multi-turn `ConversationOrchestrator` replay: **`300/300 (100.0%)`**
- **Unit tests (`npm test`):** `14/14` test files, `48/48` tests passing (`npm run typecheck` covers `src/`, `tests/`, and `scripts/`).
- **Verified live TMS sandbox host:** `https://d2fx6o52qv8n2b.cloudfront.net` (HTTP 200; `d1koyi9gmfyw6w.cloudfront.net` failed DNS resolution on 2026-12-23).
- **Target submission date:** 26 Dec 2026, 11:59 PM IST (see [decision log](docs/decision-log.md)).

## What the system provides

- **Multilingual customer chat** (`/chat/:id`) for English, Hinglish, Hindi, and Tamil.
- **Grounded shipment Q&A:** general shipment-specific questions are classified by the LLM, answered using a server-fetched allowlisted TMS snapshot, and composed only from supplied facts. Questions about the ordered product and explicit delivery-attempt-time questions use saved NDR facts directly. Attempt times are formatted in IST by the server. Unsupported or absent facts are disclosed rather than guessed; sensitive timeline details and customer fields are excluded from LLM context.
- **Evaluator API contract:**
  - `POST /api/eval/conversations` — accepts `{ awb, tms_api_key }`, returns `{ conversation_id, messages }`.
  - `POST /api/eval/conversations/:id/messages` — accepts `{ text }`, completes any confirmed TMS write before returning `{ messages }`.
- **Safe TMS write-backs** for re-attempt, address update, prepaid switch, RTO, and `STOP` opt-out, using persisted canonical payloads, SHA-256 idempotency keys, a shared per-key rate limiter with reserved capacity for interactive writes, and live-verified shipment timeline reconciliation.
- **Operations console** (`/ops`) with case list/filters (status, owner, reason), conversation messages, TMS action ledger view, shipment timeline, human takeover, and derived metrics (inbox, contacted, resolved, rescued, rescued %, RTO, opt-outs, human handoffs, median resolve time, estimated cost per rescue).
- **Deterministic safety controls** for `STOP`, abuse, prohibited promises (refund/discount/free delivery — including post-generation filtering of LLM replies), pincode serviceability, IST date/slot rules (today through +3 days, no Sundays), and PII/address redaction before LLM calls and in request logs.
- **Background workers** (non-overlapping, in-process):
  - **Reminder worker** (every 60s): sends at most one reminder at 24h on unanswered conversations, then moves them to `HUMAN_QUEUE`.
  - **Ambiguous-write recovery worker** (every 60s): reconciles `UNKNOWN` actions against the verified live TMS shipment shape with per-action error isolation.
  - **NDR poll reconciliation** (immediate startup run + every `NDR_POLL_INTERVAL_MS`, when `TMS_SYNC_API_KEY` is set) plus optional webhook auto-registration when `PUBLIC_BASE_URL` is configured.
- **Twilio trial sandbox demo** (off by default): a single configured test phone can send `/demo` through the Twilio WhatsApp Sandbox or a trial SMS number. Replies use the same `EvaluationService` pipeline as web chat and Telegram. It does not message customer phone numbers; the webhook verifies Twilio signatures and silently ignores any sender/number outside the configured test pair.

## Project documents

- [Discovery note](docs/discovery.md) — users, scope, metrics, and risks.
- [Day 1 analysis and plan](docs/day-1-analysis.md) — dataset findings, TMS contract, design, and acceptance gates.
- [Day 2 implementation](docs/day-2-implementation.md) — TMS reliability choices, action ledger, and verification.
- [Day 3 implementation](docs/day-3-implementation.md) — conversation state, evaluator API, and safety decisions.
- [Day 4 implementation](docs/day-4-implementation.md) — local evaluation, customer chat, reminders, and NDR ingestion.
- [Day 5 implementation](docs/day-5-implementation.md) — structured LLM extraction, context pipeline, and ops console.
- [Day 6 hardening](docs/day-6-hardening.md) — live TMS sandbox schema verification, shared priority limiter, recovery worker, chat fixes, `/ops` hardening, and remaining production gaps.
- [Architecture](ARCHITECTURE.md) — components, safe-write lifecycle, and operational constraints.
- [Decision log](docs/decision-log.md) — decisions and reasons.

## Primary engineering principle

TMS mutations must remain correct when a successful TMS write loses its response. The backend persists an idempotency key before each write, reuses it for every retry, and reconciles ambiguous (`UNKNOWN`) outcomes against verified shipment timeline events (`event`, `at`, `detail`) and shipment state fields before resubmitting with the exact same key.

## Environment variables

Copy `.env.example` to `.env` and configure:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection URL (Compose overrides to `db:5432`). |
| `TMS_BASE_URL` | Live sandbox: `https://d2fx6o52qv8n2b.cloudfront.net`. |
| `ACTION_ENCRYPTION_KEY` | Base64-encoded 32-byte key for AES-256-GCM encryption of per-conversation TMS keys. |
| `LLM_PROVIDER` | `disabled` (default) or `groq`. |
| `GROQ_API_KEY` / `GROQ_MODEL` | Optional Groq credentials and model (`qwen/qwen3.8-27b`). |
| `TMS_SYNC_API_KEY` | Optional tenant key enabling NDR poll reconciliation (immediate startup + periodic). |
| `TMS_WEBHOOK_SECRET` | Secret verified on `x-tms-webhook-secret` (required in production; webhooks return `503` if unset). |
| `OPS_AUTH_TOKEN` | Secret protecting `/ops` and `/api/ops/*` via Bearer or HTTP Basic auth (required in production; returns `503` if unset). |
| `TELEGRAM_BOT_TOKEN` | Optional Telegram Bot API token enabling `POST /api/channels/telegram/webhook` and `/ops` reply relay. |
| `TELEGRAM_WEBHOOK_SECRET` | Secret verified on `x-telegram-bot-api-secret-token` (required in production when Telegram is enabled). |
| `TELEGRAM_ENABLE_DEMO` | Optional (`false` by default). Set `true` on sandbox deployments to enable `/demo` and `t.me/<bot>?start=demo`. |
| `TWILIO_DEMO_ENABLED` | Optional (`false` by default). Enables the test-only Twilio inbound demo; requires the three settings below and `PUBLIC_BASE_URL`. |
| `TWILIO_AUTH_TOKEN` | Twilio Account Auth Token used only to validate `X-Twilio-Signature`; never expose it in the browser or commit it. |
| `TWILIO_TEST_RECIPIENT` | The one permitted test phone, in E.164 format (for example `+919876543210`). No other sender can create or use a demo conversation. |
| `TWILIO_SENDER_ADDRESS` | Expected inbound Twilio address, e.g. WhatsApp Sandbox `whatsapp:+14155238886`, or your trial SMS number `+1...`. |
| `PUBLIC_BASE_URL` | Optional public HTTPS base URL; auto-registers TMS and Telegram webhooks on startup when configured. |
| `NDR_POLL_INTERVAL_MS` | Polling interval in ms (default `120000`, min `60000`). |
| `AUTOMATION_CASE_COST_INR` | Configurable per-case cost assumption for estimated cost/rescue (default `1.5`). |

## Local startup & commands

Preferred local startup:

```bash
cp .env.example .env
# replace ACTION_ENCRYPTION_KEY with a generated 32-byte base64 key
docker compose up --build
```

The container automatically runs `npm run db:migrate && npm start`. Open:

- Health (liveness): `http://localhost:3000/health`
- Readiness (DB check): `http://localhost:3000/ready`
- Ops console: `http://localhost:3000/ops`
- Customer chat: `http://localhost:3000/chat/<conversation_id>`

### Try the Twilio demo on a free trial

The demo works with Twilio's **WhatsApp Sandbox** and does not require buying a number, creating a Messaging Service, or configuring outbound API credentials. It is intentionally limited to one test phone and starts only when that phone sends an inbound message.

1. In Twilio Console, open **Messaging → Try it out → Send a WhatsApp message** (WhatsApp Sandbox). Follow the page's instructions to join the Sandbox from your own WhatsApp number.
2. Deploy this app at a public HTTPS address. On Render, set `PUBLIC_BASE_URL` to the service URL (for example `https://your-service.onrender.com`) and set:
   - `TWILIO_DEMO_ENABLED=true`
   - `TWILIO_AUTH_TOKEN` to the Account Auth Token from Twilio Console
   - `TWILIO_TEST_RECIPIENT` to the same phone that joined, in E.164 format
   - `TWILIO_SENDER_ADDRESS=whatsapp:+14155238886` (the Sandbox sender shown by Twilio; use the sender displayed in your Sandbox if it differs)
3. In the WhatsApp Sandbox settings, set **When a message comes in** to `https://your-service.onrender.com/api/channels/twilio/webhook`, method **HTTP POST**. Set the exact same public URL as `PUBLIC_BASE_URL`; Twilio signature verification depends on it.
4. Restart/redeploy the service, then send `/demo` from the joined WhatsApp number. The app creates a sandbox TMS tenant, opens an available demo NDR, and replies with the greeting and demo AWB. Continue chatting naturally; `/status` reports the conversation and `/reset` unlinks it.
5. Apply the new database migration during deployment (`npm run db:migrate`; the Docker entrypoint already does this).

For **trial SMS** instead, configure the Twilio trial phone number's incoming-message webhook to the same endpoint, set `TWILIO_SENDER_ADDRESS` to that number in E.164 format, and set `TWILIO_TEST_RECIPIENT` to a Twilio-verified test recipient. Trial SMS can only be sent to verified recipients and may include Twilio trial branding; country-specific restrictions apply. Choose only one channel/sender for this demo.

If you run locally, use an HTTPS tunnel and put its public URL in both Twilio and `PUBLIC_BASE_URL`. Never paste Twilio credentials into chat or source control. The Twilio demo is **not** customer outreach: production outreach still needs a customer-contact/consent source, approved message templates, an outbox, and outcome data.

Useful scripts:

```bash
npm run typecheck    # Typecheck src/, tests/, and scripts/
npm run build        # Compile TypeScript (src/) to dist/
npm test             # Run Vitest unit test suite
npm run eval:pilot   # Replay local 300-case pilot pack (requires data/pilot-pack/)
npm run smoke -- https://your-service.onrender.com   # Live smoke test + sample rescue flow
npm run db:migrate   # Apply Drizzle PostgreSQL migrations
```

## Deployment notes

- Run a **single API replica** while reminder/recovery/poll timers and the per-key rate limiter are in-process.
- Ensure migrations `drizzle/0005_loving_exiles.sql`, `drizzle/0006_easy_boomerang.sql`, `drizzle/0007_zippy_caretaker.sql`, and `drizzle/0008_fine_amphibian.sql` are committed and applied on deployment.
- Keep `data/pilot-pack/` and `.env` out of Git (both are ignored).
