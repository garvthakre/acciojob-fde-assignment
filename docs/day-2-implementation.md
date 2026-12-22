# Day 2 — TMS reliability core

## Objective

Build the part of the system that makes external TMS writes safe under timeouts, retries, restarts and rate limiting. This is the highest-risk area because a duplicate re-attempt creates a real courier-operation error.

## Decisions made

### Persist an action before each TMS mutation

**Decision:** Every re-attempt, address update, prepaid switch, RTO and opt-out is represented by a `delivery_actions` record before the TMS call.

**Why:** A retry after process restart must find the original request and idempotency key. A request held only in memory cannot be recovered or audited.

### Derive idempotency keys from canonical input

**Decision:** Create a SHA-256 key from action version, AWB, action type and recursively sorted JSON payload.

**Why:** Identical customer-confirmed outcomes generate the same TMS key independent of field order or restart. A materially different outcome produces a different key.

### Treat timeout/5xx write outcomes as unknown, not failed

**Decision:** The client retries transient errors using the same key. If the result is still not known, the action is stored as `UNKNOWN`, not immediately repeated with a new action.

**Why:** The TMS can commit a write and lose its response. Marking it failed and creating a new action is the exact double-reschedule failure the brief warns about.

### Reconcile from shipment data before re-submission

**Decision:** An ambiguous action first reads shipment evidence. If evidence shows the action applied, mark it `SUCCEEDED`; otherwise resubmit only the original canonical request with the original idempotency key.

**Why:** This gives the TMS deduplication contract a durable application-side companion and creates an auditable recovery path.

### Limit independently per tenant key

**Decision:** Use a per-key sliding-window limiter at 30 requests per 60 seconds. Honour `Retry-After` for 429 responses and use exponential backoff plus jitter for transient 5xx/network errors.

**Why:** The documented quota is per key. One tenant's background sync must not delay another tenant's request, and a TMS-directed wait is more accurate than a guessed delay.

### Validate delivery rules before TMS writes

**Decision:** Re-attempt slots are limited to morning/afternoon/evening. Dates are calculated in IST and restricted to today through three days ahead, excluding Sunday.

**Why:** Invalid courier instructions should never reach the TMS, even if a customer or future LLM extraction suggests one.

## Implemented

- Fastify/TypeScript project foundation and environment template.
- PostgreSQL schema and Drizzle migrations for conversations, action ledger and shipment events.
- TMS client: auth, pagination, webhook registration, pincode lookup and all write endpoints.
- Per-key sliding-window limiter, retry/backoff, 429 `Retry-After` support.
- Canonical payloads, SHA-256 idempotency keys and in-memory/PostgreSQL repository adapters.
- Ambiguous-write reconciliation service.

## Verification

- Created a temporary sandbox tenant and verified authenticated NDR read/pagination. No key was saved or committed.
- TypeScript build passes.
- Tests cover pagination, 429, sliding-window delay, Sunday/date restriction, lost write response, duplicate replay prevention and shipment-first recovery.

## Known limitations carried to later days

- The exact shipment timeline event shape needs confirmation against real write responses before a production evidence matcher is finalised.
- Background polling, webhook reconciliation and recovery scheduling will be added with the worker/reminder implementation.
