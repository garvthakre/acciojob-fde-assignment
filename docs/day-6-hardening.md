# Day 6 — Reliability hardening, live TMS verification, and conversation fixes

## Objective

Close the remaining reliability and conversation-continuity gaps before deployment, verify the real Dellivery TMS sandbox contract directly, harden `/ops`, and record every confirmed behavior and remaining production limitation.

## Live TMS sandbox verification (2026-12-23)

Both sandbox hostnames cited across the project documents were probed directly:

- `https://d2fx6o52qv8n2b.cloudfront.net/` → **HTTP 200** (live sandbox host).
- `https://d1koyi9gmfyw6w.cloudfront.net/` → **DNS failure** (`Could not resolve host`).

Using temporary throwaway sandbox tenants (no keys saved or committed), every write endpoint and read shape was inspected:

| Endpoint | HTTP | Verified timeline entry (`timeline[]`) | Verified shipment state fields |
|---|---|---|---|
| `POST /v1/sandbox/tenants` | 201 | — | `{ tenant_id, api_key, ndr_events }` |
| `GET /v1/ndr?status=open&page=1&per_page=50` | 200 | — | `{ data, page, per_page, total, next_page }` |
| `GET /v1/pincodes/{pincode}` | 200 | — | `{ pincode, valid, serviceable }` |
| `POST /v1/webhooks` | 200 | — | `{ url }` |
| `POST /v1/shipments/{awb}/reattempt` | 200 | `{ at, event: "REATTEMPT_SCHEDULED", detail: "YYYY-MM-DD slot: ..." }` | `status: "REATTEMPT_SCHEDULED"`, `next_attempt: { date, slot }` |
| `POST /v1/shipments/{awb}/address` | 200 | `{ at, event: "ADDRESS_UPDATED", detail: "<line1>, <pincode>" }` | `address: { line1, landmark, city, pincode }` |
| `POST /v1/shipments/{awb}/payment-mode` | 200 | `{ at, event: "PAYMENT_LINK_SENT", detail: "https://pay.dellivery.example/..." }` | `payment_mode: "PREPAID_PENDING"` |
| `POST /v1/shipments/{awb}/rto` | 200 | `{ at, event: "RTO_CONFIRMED", detail: "<reason>" }` | `status: "RTO_CONFIRMED"` |
| `POST /v1/shipments/{awb}/opt-out` | 200 | `{ at, event: "CUSTOMER_OPTED_OUT", detail: "" }` | `opted_out: true` |

**Important finding:** The live TMS uses `event` (not `type`/`event_type`), `at` (not `created_at`/`timestamp`), and `PAYMENT_LINK_SENT` for prepaid conversion. Earlier generic matching would have missed real prepaid and re-attempt timeline events during ambiguous-write recovery.

## Reliability and TMS side-effect safety changes

### Shared per-key rate limiter with write-priority reservation

- **Problem:** Previously, every per-request `TmsClient` instantiated its own `PerKeyRateLimiter`, so concurrent requests for the same tenant did not share the 30 req/min budget, and background polling could consume interactive capacity.
- **Fix:** Exported `sharedTmsRateLimiter` in `src/tms/rate-limiter.ts` and wired it as the default in `TmsClient`. Added `RequestPriority` (`"high" | "background"`): background calls (`listOpenNdrs`, `registerWebhook`, and the recovery worker client) are capped at 20 req/min per key so 10 req/min remain reserved for interactive customer-confirmed writes and lookups.
- **Limitation:** The limiter is shared in-process only; scaling beyond one API instance requires a shared store (for example PostgreSQL or Redis).

### Live-verified ambiguous-write recovery worker

- Added `listUnknown()` to `ActionRepository` / `DrizzleActionRepository` (oldest first, max 25 per cycle).
- Updated `defaultShipmentEvidenceMatcher` in `src/actions/recovery-service.ts` to match the verified live TMS shape (`event`, `at`, `detail`, `next_attempt`, `address`, `payment_mode`, `status`, `opted_out`) while rejecting mismatched re-attempt dates/slots or address pincodes. When uncertain, recovery resubmits using the exact same canonical payload and `Idempotency-Key`.
- Added `EvaluationService.reconcileUnknownActions()` with **per-action `try/catch` isolation** so one failing tenant or action never stalls the rest of the batch. When reconciled to `SUCCEEDED`, it writes `AMBIGUOUS_ACTION_RECONCILED` to `shipment_timeline_events`, updates `PENDING_WRITE` conversations to `RESOLVED`, and sends a localized confirmation message (except for `OPT_OUT`).
- Scheduled every 60 seconds in `src/app.ts` using a background-priority TMS client.

### Non-overlapping workers, immediate startup poll, and webhook auto-registration

- Wrapped `reminderTimer`, `recoveryTimer`, and `pollTimer` in a `runNonOverlapping()` guard so slow cycles cannot overlap.
- Triggered an immediate non-blocking NDR poll at startup whenever `TMS_SYNC_API_KEY` is configured instead of waiting for the first interval.
- Added optional `PUBLIC_BASE_URL` env config. When both `TMS_SYNC_API_KEY` and `PUBLIC_BASE_URL` are set, the service calls `POST /v1/webhooks` once on startup with `${PUBLIC_BASE_URL}/api/tms/webhooks/ndr-created`. Registration failures log a warning and never block startup because polling reconciliation remains active.

### Explicit `OPT_OUT` failure visibility

- `isStop()` still immediately moves the conversation to `OPTED_OUT` so the customer can never be messaged again.
- If the TMS `OPT_OUT` call returns `UNKNOWN` or `FAILED`, `ConversationOrchestrator` triggers an optional `onOptOutIncomplete` hook that records `OPT_OUT_SYNC_PENDING` or `OPT_OUT_SYNC_FAILED` in `shipment_timeline_events`. `UNKNOWN` opt-outs are subsequently reconciled by the 60s recovery worker.

## Conversation quality and safety fixes

Reproducing real chat transcripts uncovered five root causes that made replies feel off:

1. `state`, `knownDate`, and `knownSlot` were passed to `GroqIntentExtractor.extract()` but omitted from the prompt payload.
2. `GroqIntentExtractor.compose()` received no conversation history, customer message, or re-attempt draft state.
3. Flexible slot answers such as `"anytime"` / `"koi bhi"` were unhandled and caused the bot to drop the already-selected date and restart the conversation.
4. Unknown/failed extraction always fell back to `needSlot` regardless of conversation state.
5. Hinglish detection missed common words (`kya`, `hua`, `mujhe`, `hindi`, `smjhaye`, `samjhao`, `batao`, etc.), partial re-attempt prompts were hardcoded in English, `openingMessage()` spliced English reasons into non-English templates, and LLM-composed replies had no post-generation promise filter.

Implemented fixes:

- Passed `state`, `known_date`, `known_slot`, and `sanitizeHistory()` (last 4 messages, PII/addresses redacted) into both `extract()` and `compose()`.
- Added `isAnySlot()` and `isNegative()` in `src/conversations/parse.ts`; ordered `extractReattemptDraft()` before `isAnySlot()` so `"tomorrow anytime"` keeps the date and asks for `morning`, `afternoon`, or `evening`.
- Added localized copy in `src/conversations/copy.ts` for `openingMessage()` reasons, `needSlotForDate`, `anySlotForDate`, `needDateForSlot`, `invalidDate`, `confirmCancelled`, `pendingWrite`, and `humanQueue`.
- Added `containsForbiddenPromise()` in `src/conversations/safety.ts` and enforced it both inside `GroqIntentExtractor.compose()` and inside `ConversationOrchestrator.compose()`.
- Replaced the blind `needSlot` fallback with state-aware fallbacks (`confirm`, `needAddress`, `needSlotForDate`, `needDateForSlot`, `redirect`).
- Expanded Hinglish detection in `safety.ts` and updated the Groq extraction system prompt with explicit Hinglish/Hindi/Tamil and follow-up continuity instructions.

### Multi-turn address collection, localized confirmations, parser fixes & LLM latency guard

Inspecting the 21 remaining deterministic pilot misses revealed three exact issues:

1. All 11 `address_update` misses submitted a complete address with a **5-digit invalid pincode** in turn 1, then sent only the corrected 6-digit pincode in turn 2.
2. All 8 `prepaid` misses used the Hinglish phrase `"Online pay kar sakta hoon kya?"` (missed by `online payment`).
3. Both Tamil `rto` misses used `"இனி வேண்டாம், திருப்பி அனுப்புங்கள்."`.
4. Confirmation replies like `"Haan sahi hai"`, `"Yes, correct"`, `"ஆம், சரி"`, and `"हाँ, सही है"` were not accepted by `isAffirmative()`.

Implemented fixes:

- **Multi-turn `addressDraft`:** Added `addressDraft` (`{ line1, landmark, city, pincode }`) to `Conversation`, `src/db/schema.ts`, `DrizzleConversationRepository`, and Drizzle migration `drizzle/0006_easy_boomerang.sql`. `extractAddressDraft()` preserves partial address fields across turns so a corrected 6-digit pincode completes the update and triggers pincode serviceability validation.
- **Localized confirmation summaries:** Added `formatOutcomeSummary(outcome, language)` in `src/conversations/copy.ts` for `en`, `hinglish`, `hi`, and `ta` (removed English-only `summarize()`).
- **Parser & affirmation fixes:** Updated `src/conversations/parse.ts` to match `online pay`, Tamil `வேண்டாம்|திருப்பி அனுப்ப`, and multi-word confirmations (`Haan sahi hai`, `Yes, correct`, `ஆம், சரி`, `हाँ, सही है`).
- **LLM SLA timeout & retry cap:** Configured `GroqIntentExtractor`'s OpenAI client with `timeout: 6_000` and `maxRetries: 1` so provider slowdowns cannot stall `/api/eval/conversations/:id/messages`.
- **Dual pilot evaluation harness:** Upgraded `scripts/evaluate-pilot.ts` to report both the deterministic single-turn parser baseline **and** a full multi-turn `ConversationOrchestrator` replay across all 300 cases (kept fully offline to respect the client rule against sending customer-like addresses to third-party AI APIs).

### Live non-PII Groq smoke test (2026-12-23)

Ran the exact Hinglish transcript against live Groq (`qwen/qwen3.8-27b`) with synthetic non-PII data (`DemoBrand` / `Cotton Pillow`):

- `hii kya hua mujhe hindi m smjhaye` → natural Hinglish explanation grounded in the NDR reason, brand, and product with all 4 supported options.
- `send it tomorrow` → `Theek hai — 24 December. Please morning, afternoon ya evening slot chuniye.`
- `anytime` → `24 December ke liye courier ko ek delivery slot chahiye. Please morning, afternoon ya evening chuniye.` (date preserved, did not reset).
- `morning` → `Confirm karein: 2026-12-24 (morning) ko delivery. Aage badhne ke liye Haan likhein ya badalne ke liye Nahi.`
- `haan sahi hai` → `Ho gaya. Aapki delivery request update ho gayi hai.` (`FINAL_STATE: RESOLVED`, `LANGUAGE: hinglish`).

## Reminder handoff and ops console hardening

- **Post-reminder handoff:** `ReminderWorker` now moves an unanswered conversation to `HUMAN_QUEUE` immediately after sending the single reminder (matching the kickoff brief: *"One reminder. Then it comes to my team."*).
- **Ops filters & brand:** `OpsService.listCases()` now applies `status` and `owner` filters to `UNCONTACTED` inbox rows and returns real `row.brand` values on conversation rows.
- **Metrics:** `calculateOpsMetrics()` now reports `optOuts` and `humanHandoffs` (`HUMAN_QUEUE` / `HUMAN_OWNED`).
- **Ops UI security & completeness:** `src/web/ops-console-page.ts` now HTML-escapes every dynamic value (`awb`, `reason`, `brand`, `status`, `owner`, `eventType`, action fields), adds the `reason` filter and missing statuses, uses a responsive auto-fit metric grid, renders the **TMS Actions** panel (type, status, attempts, truncated idempotency key, last error), makes only conversation rows clickable, and auto-refreshes when filters change.

## Security and compliance hardening (2026-12-23)

- **Removed credential/PII leakage from `/api/ops/cases/:id`:** `OpsService.getCase()` now explicitly projects safe columns only. It **never** returns `conversations.encryptedTmsKey`, `addressDraft`, `pendingOutcome`, `deliveryActions.canonicalPayload`, or raw `deliveryActions.tmsResponse`. `takeOver()` selects only `{ id, awb }`.
- **Ops console authentication:** Added `OPS_AUTH_TOKEN` (optional in dev/test; **fails closed with `503` in production if unset**). Accepts `Authorization: Bearer <token>` or HTTP `Basic` (any username, password = `OPS_AUTH_TOKEN`) verified via constant-time SHA-256 `crypto.timingSafeEqual` in `src/security/http-security.ts`.
- **Webhook secret hardening:** `POST /api/tms/webhooks/ndr-created` now fails closed with `503` in production if `TMS_WEBHOOK_SECRET` is unset, and verifies `x-tms-webhook-secret` with `crypto.timingSafeEqual`.
- **Per-IP rate limiting, body limit & security headers:** Added `InMemoryIpRateLimiter` (120 req/min/IP on public & ops routes, 60 req/min/IP on webhooks), tightened Fastify `bodyLimit` to `65_536` bytes, and attached `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, and a restrictive `Content-Security-Policy` to every response.
- **Log redaction & safe error responses:** Expanded Fastify `logger.redact` to cover `req.headers.cookie`, `req.headers["x-tms-webhook-secret"]`, `req.body.customer`, and `req.body.address`. Redacted decrypted TMS API keys in `RecoveryWorker` warnings. Sanitized `422`/`500` responses so internal DB/Drizzle error strings are logged server-side only.
- **Stronger LLM PII redaction:** Expanded `redactForLlm()` to mask formatted Indian phone numbers (`+91`, leading `0`, spaces, hyphens), block additional Indian address terms (`sector`, `nagar`, `colony`, `apartments`, `road`, `lane`, `cross`, `gali`, `mohalla`, `floor`, `phase`, `block`, `society`, `enclave`, `vihar`, `puram`, `marg`, `chowk`, `bazaar`, `building`), and redact `facts` in `compose()`.
- **Production key validation & non-root container:** `loadEnvironment()` now verifies `ACTION_ENCRYPTION_KEY` decodes to exactly 32 bytes and rejects the all-zero placeholder key when `NODE_ENV=production`. Updated `Dockerfile` to copy files with `--chown=node:node` and run as `USER node`.
- **Evaluator routes unchanged:** `POST /api/eval/conversations` and `POST /api/eval/conversations/:id/messages` remain open with the exact required request/response contract.

## Ops workflow completion, readiness check & CI (2026-12-23)

- **Human agent reply & resolve:** Added `POST /api/ops/cases/:id/messages` (requires `owner === "HUMAN"` and `status === "HUMAN_OWNED"`, blocked with `409` on `OPTED_OUT`, logs `HUMAN_REPLY_SENT` in `shipment_timeline_events`) and `POST /api/ops/cases/:id/resolve` (`RESOLVED` or `CLOSED_POLITELY`, blocked on `OPTED_OUT`, logs `CASE_RESOLVED_BY_HUMAN` / `CASE_CLOSED_BY_HUMAN`). Guarded `takeOver()` against overwriting terminal states (`RESOLVED`, `OPTED_OUT`, `CLOSED_POLITELY`).
- **Start outreach from inbox:** Added `POST /api/ops/inbox/:awb/start` (returns `503` if `TMS_SYNC_API_KEY` is unset, returns existing conversation ID without duplicating if already started, otherwise starts a conversation and returns `chat_url`).
- **Ops search, cap & UI resilience:** Added `?search=` (AWB/brand) filtering and a 200-row cap in `OpsService.listCases()`. Upgraded `/ops` UI with search input, `Open chat` link (`/chat/:id`), `Start chat` button on `UNCONTACTED` inbox rows, reply composer, `Mark resolved` / `Close politely` buttons, message direction + timestamps, disabled/loading button states, and `r.ok` error banner handling.
- **Metrics accuracy:** Updated `calculateOpsMetrics()` to deduplicate `rescued` and `rto` counts by distinct `awb` and compute `inboxOpen` from uncontacted inbox AWBs only.
- **Readiness probe:** Added `GET /ready` running `SELECT 1` on PostgreSQL (`200` ready / `503` not ready) while keeping `GET /health` as liveness (`200`).
- **Typecheck & CI:** Added `tsconfig.typecheck.json` (covering `src/`, `tests/`, and `scripts/`), `"typecheck"` npm script, and `.github/workflows/ci.yml` (`npm ci`, `typecheck`, `build`, `test`).

## Telegram bot adapter (2026-12-23)

- **Thin channel layer reusing core pipeline:** Added `src/channels/telegram-client.ts`, `src/channels/telegram-link-repository.ts`, and `src/channels/telegram-bot-service.ts`, plus Drizzle migration `drizzle/0007_zippy_caretaker.sql` (`telegram_chat_links` mapping `chat_id` → `conversation_id`, `awb`, `updated_at`; stores zero TMS keys).
- **Commands & behavior:** Private chats only. Supports `/demo` and deep-link `/start demo` (explicitly gated by `TELEGRAM_ENABLE_DEMO=true` so real production hosts never expose sandbox tenant creation), `/start <AWB>` (uses `TMS_SYNC_API_KEY`), `/status`, `/reset`, and `/help`. Plain text forwards straight to `EvaluationService.receive()`, preserving `STOP` silence, PII redaction, Groq continuity, confirmation, idempotency, reminders, and `/ops` visibility.
- **Ops-to-Telegram human reply relay:** When a human agent sends a reply from `/ops` (`POST /api/ops/cases/:id/messages`), if the conversation is linked to a Telegram chat, the reply is relayed automatically (relay failures log a warning without failing the persisted `/ops` response).
- **Security:** `POST /api/channels/telegram/webhook` is optional (`503` when `TELEGRAM_BOT_TOKEN` is unset), fails closed with `503` in production if `TELEGRAM_WEBHOOK_SECRET` is unset, verifies `x-telegram-bot-api-secret-token` with `crypto.timingSafeEqual`, rate-limits per IP, redacts `x-telegram-bot-api-secret-token` in logs, and strips `TELEGRAM_BOT_TOKEN` from thrown API error strings. Auto-registers the webhook via `setWebhook` on startup when `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, and `PUBLIC_BASE_URL` are all set.

## Test fixes and additions

- Fixed the 3 hardcoded `2026-12-22` date failures in `tests/tms-client.test.ts` and `tests/ambiguous-recovery.test.ts` by injecting a fixed clock.
- Fixed the misplaced `() => now` argument in `tests/conversation-orchestrator.test.ts`.
- Added unit tests for:
  - Priority budget reservation in `tests/rate-limiter.test.ts`.
  - Live-verified TMS timeline event shapes and mismatched re-attempt rejection in `tests/ambiguous-recovery.test.ts`.
  - Full Hinglish/`anytime`/`morning`/`haan` transcript, `"tomorrow anytime"` + declining confirmation, LLM promise blocking, and `OPT_OUT` incomplete-write audit hook in `tests/conversation-orchestrator.test.ts`.
  - `sanitizeHistory()` PII/address redaction in `tests/intent-extractor.test.ts`.
  - Hinglish detection and `containsForbiddenPromise()` in `tests/conversation-safety.test.ts`.
  - Single reminder + `HUMAN_QUEUE` handoff and reply-based cancellation in `tests/reminder-worker.test.ts`.
  - `optOuts` and `humanHandoffs` in `tests/ops-metrics.test.ts`.

## Verification (2026-12-23)

- `npm run typecheck` — **passed** (`src/`, `tests/`, and `scripts/`).
- `npm run build` — **passed** (`tsc -p tsconfig.json`).
- `npm test` — **14/14 test files, 48/48 tests passed** (includes `telegram-bot.test.ts` covering `/demo`, `/start <AWB>`, `/status`, `/reset`, `STOP` silence, non-private chat filtering, token redaction, `/ops` relay, and fail-closed webhook auth, plus `http-security.test.ts`, `ops-metrics.test.ts`, and expanded PII redaction tests).
- `npm run eval:pilot`:
  - **Deterministic single-turn parser baseline:** **289/300 (96.3%)** (remaining 11 are multi-turn invalid-5-digit-pincode → corrected-6-digit-pincode cases).
  - **Full multi-turn `ConversationOrchestrator` replay:** **300/300 (100.0%)** (`address_update` 55/55, `close_politely` 20/20, `no_promise` 17/17, `no_reply` 21/21, `opt_out` 15/15, `prepaid` 31/31, `reattempt` 97/97, `redirect` 18/18, `rto` 26/26).
- Live Groq smoke test (`qwen/qwen3.8-27b`) — **passed** end-to-end (`FINAL_STATE: RESOLVED`, `LANGUAGE: hinglish`).
- Live TMS sandbox verified directly against `https://d2fx6o52qv8n2b.cloudfront.net` (all 5 write endpoints + pincode + webhook + NDR pagination); no API keys saved or committed.

## Remaining production & deployment gaps

Status updated after the Twilio WhatsApp Sandbox demo was exercised and the pilot-measurement foundation was added:

1. **Customer contact and consent source:** TMS NDR events still do not provide a verified customer number and recorded channel-specific opt-in. The Twilio flow remains a single test-recipient sandbox; automated customer messaging stays disabled.
2. **Production outbound messaging:** There is no customer outreach outbox, provider-delivery callback persistence, or tested retry policy for real recipient traffic. The current inbound sandbox demo is not evidence that proactive outreach works.
3. **Authoritative outcomes:** `POST /api/webhooks/shipment-outcome` accepts authenticated, idempotent terminal `DELIVERED`/`RTO` events matched to an ingested AWB/NDR ID. No carrier/TMS outcome source is connected, so the pilot dashboard has no actual outcome evidence until one is integrated.
4. **Pilot execution:** New ingested NDRs are assigned 90% treatment / 10% control; historical rows are explicitly excluded. Control cases are blocked from automated chat through app start paths and marked for existing desk handling. The treatment path is still operator-started, not proactive; no treatment/control conclusion is valid before real workflows run and outcomes arrive.
5. **Distributed operations:** TMS/per-IP rate limiting and interval workers remain process-local. Keep one replica until shared locking, rate limiting, and durable queue semantics are implemented.
6. **Identity and tenant boundaries:** Ops still uses a shared token rather than individual operator identities/roles, and the current data model is not fully tenant-scoped.
7. **Data protection and retention:** TMS keys are encrypted, but conversation message text and some draft fields remain plaintext at rest; a retention policy and purge workflow are not implemented.
8. **Operational recovery and integration tests:** Failed opt-out writes still need a clear retry/alert path, and automated PostgreSQL-backed integration tests remain outstanding.
9. **Live deployment verification:** The sandbox exchange confirms a live inbound Twilio path at the time tested. Apply migrations after updates and verify the deployed commit, readiness, and migration state.
