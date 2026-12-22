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
