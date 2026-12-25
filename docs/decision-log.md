# Decision log

## 2026-12-21 — Use a persistent Node/TypeScript service and PostgreSQL

**Decision:** Build one backend service with a durable PostgreSQL action ledger and a React frontend.

**Why:** The core risk is correct side effects under retry, restart and lost responses. Durable records and a long-running worker simplify idempotency, reminders, rate limiting and recovery.

**Rejected for v1:** serverless-only architecture. It can work, but durable scheduling and shared per-key limiting add unnecessary complexity within the build window.

## 2026-12-21 — Make code authoritative for policy and writes

**Decision:** Use an LLM only for language detection, intent/field extraction, and reply phrasing. Backend code validates state and executes actions.

**Why:** STOP, no-discount/no-refund policy, pincode validity, date rules and idempotent writes must be deterministic and auditable.

## 2026-12-21 — Require confirmation before every TMS mutation

**Decision:** Show a normalized summary and wait for explicit confirmation before writing re-attempt, address, payment mode or RTO.

**Why:** It prevents wrong extraction from becoming a courier instruction and matches the sample conversations' confirmation turns.

## 2026-12-21 — Poll and subscribe to webhooks

**Decision:** Register a webhook but continuously poll open NDRs.

**Why:** The TMS engineer explicitly says webhooks can drop events. Polling is the reconciliation mechanism.

## 2026-12-21 — Treat the earlier deadline as binding

**Decision:** Plan to submit by 26 Dec, 11:59 PM IST.

**Why:** The current official rules page says 26 Dec while the challenge screen says 27 Dec. Submit at least a day before the later displayed date.

## 2026-12-21 — Make TMS host configurable

**Decision:** Read the TMS base URL from `TMS_BASE_URL`.

**Why:** The client brief references one sandbox host and the pilot-pack README references another. Configuration avoids a code change if evaluation uses a different host.

## 2026-12-23 — Verify and target live TMS sandbox host and exact timeline contract

**Decision:** Use `https://d2fx6o52qv8n2b.cloudfront.net` as the active sandbox host and match recovery evidence against the verified `timeline: [{ at, event, detail }]` contract (including `PAYMENT_LINK_SENT` for prepaid) plus shipment state fields (`next_attempt`, `address`, `payment_mode`, `status`, `opted_out`).

**Why:** Direct probing on 2026-12-23 returned HTTP 200 on `d2fx6o52qv8n2b.cloudfront.net` and DNS failure on `d1koyi9gmfyw6w.cloudfront.net`. The live contract differs from generic `type`/`created_at`/`PREPAID` assumptions, so matching the real shape avoids false negatives and unnecessary retries during ambiguous-write reconciliation.

## 2026-12-23 — Share one priority-aware rate limiter per process

**Decision:** Replace per-client `PerKeyRateLimiter` instances with a shared `sharedTmsRateLimiter` (30 req/min/key total; background calls capped at 20 req/min).

**Why:** Per-request `TmsClient` instances previously did not share tenant budgets, and polling/recovery could starve customer-confirmed writes. Keeping 10 req/min reserved for interactive requests protects evaluator latency while respecting the legacy 30/min quota.

## 2026-12-23 — Pass redacted short conversation context to both LLM extract and compose

**Decision:** Include `state`, `known_date`, `known_slot`, redacted `customer_message`, and the last 4 redacted turns in LLM requests, paired with a deterministic post-generation promise filter (`containsForbiddenPromise`).

**Why:** Without conversation context, follow-up replies like `"anytime"` lost the already-selected date and caused repetitive generic apologies. Post-generation filtering ensures LLM phrasing can never violate the no-discount/no-refund rule.

## 2026-12-25 — Ground shipment Q&A in an allowlisted TMS read

**Decision:** Route shipment questions through an LLM classifier, fetch the shipment server-side by the conversation AWB, project a small allowlist of non-sensitive facts, and require the answer model to cite supplied fact IDs. Reject unsupported facts and queue support if the TMS lookup fails.

**Why:** Natural-language understanding should generalize across question phrasing, while shipment facts must come from the TMS rather than model memory. The model receives neither the TMS credential nor arbitrary shipment fields and has no write capability on this path.

## 2026-12-23 — Move unanswered conversations to `HUMAN_QUEUE` after one reminder

**Decision:** Immediately after `ReminderWorker` sends the single 24h reminder, transition the conversation state to `HUMAN_QUEUE`.

**Why:** Matches the kickoff requirement (*"One reminder. Then it comes to my team."*) and surfaces stalled cases cleanly in `/ops` without spamming customers.

## 2026-12-23 — Keep inline HTML UIs and non-overlapping in-process workers for v1

**Decision:** Retain single-file inline HTML pages for `/chat/:id` and `/ops` (with full HTML escaping) and wrap all in-process `setInterval` workers with overlap guards, documenting the single-instance deployment requirement.

**Why:** Avoids a risky frontend rewrite before the 26 Dec deadline while ensuring XSS safety, deterministic worker execution, immediate startup NDR sync, and optional webhook registration.

## 2026-12-23 — Persist multi-turn `addressDraft` and cap LLM latency

**Decision:** Store partial address fields (`line1`, `landmark`, `city`, `pincode`) in `conversations.address_draft` (migration `0006`), keep pilot-pack replay offline from third-party LLMs, and cap Groq calls at `6_000 ms` timeout with `maxRetries: 1`.

**Why:** Eleven of the 300 pilot conversations intentionally send an invalid 5-digit pincode first and correct it in the next turn; persisting `addressDraft` took the full multi-turn orchestrator replay to 300/300 (100.0%). Keeping the replay offline honors the legal constraint against sending customer-like addresses to third-party AI APIs, and the timeout protects evaluator endpoint latency.

## 2026-12-23 — Fail closed on `/ops` and webhooks in production without blocking evaluator routes

**Decision:** Project explicit safe fields in `OpsService.getCase()` (never returning `encryptedTmsKey`, raw `canonicalPayload`, or `tmsResponse`), require `OPS_AUTH_TOKEN` on `/ops` + `/api/ops/*` and `TMS_WEBHOOK_SECRET` on `/api/tms/webhooks/ndr-created` in production (`503` if unset, constant-time `timingSafeEqual` when set), add security headers/body limit/IP rate limits, harden `redactForLlm()`, and run the container as `USER node`.

**Why:** Failing closed on internal/webhook routes prevents accidental exposure or spoofed NDR events in production while keeping the mandatory `/api/eval/*` endpoints open with no startup crash if optional webhook syncing is not configured.

## 2026-12-23 — Add Telegram as a thin channel adapter (defer WhatsApp Business API)

**Decision:** Integrate Telegram via `POST /api/channels/telegram/webhook` and `telegram_chat_links` (migration `0007`), delegating all messages to `EvaluationService`, gating `/demo` behind `TELEGRAM_ENABLE_DEMO=true`, and deferring Meta WhatsApp Business API beyond v1.

**Why:** WhatsApp Business verification and template approval take longer than the remaining build window. Telegram gives judges an instant live demo with zero approval friction while keeping one single source of truth for safety, `STOP`, PII redaction, idempotency, and `/ops` human takeover/reply.
