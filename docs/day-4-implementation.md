# Day 4 — Evaluation, reminders, and customer surface

## Objective

Make the conversation behavior measurable against the supplied 300-case pack, provide a customer-facing chat surface, and add the operational work that happens outside a single inbound message.

## Decisions made

### Keep raw pilot data local, not public

**Decision:** Extract the supplied pilot pack into `data/pilot-pack/`; ignore all raw contents in Git except `data/README.md`.

**Why:** The pack is needed repeatedly to replay all sample conversations, but the public repository should not contain customer-like names, phones, addresses or provided test data.

### Make the evaluation harness dependency-free

**Decision:** Add a TypeScript command that reads the 300 JSONL records locally and reports outcome match rates by action.

**Why:** It creates a repeatable baseline before the LLM adapter is introduced, makes regressions visible, and does not require a database, browser, or TMS writes.

### Do not make the live customer UI expose tenant keys

**Decision:** The evaluator endpoints accept the temporary key because the challenge requires it. The future browser UI uses a pre-created conversation ID instead; it must never ask customers for a TMS key.

**Why:** Tenant credentials are an integration concern, not customer data. This keeps the demo route separate from the production customer experience.

## Implemented in this increment

- Local pilot pack available under ignored `data/pilot-pack/`.
- `npm run eval:pilot` baseline harness, grouped by expected outcome.
- A browser chat at `/chat/:conversationId`, with a WhatsApp-style customer surface that only uses the opaque conversation ID.
- Read-only message endpoint for the browser chat; the mandatory evaluator routes remain unchanged.
- A durable one-reminder record per conversation, scheduled for 24 hours after creation and cancelled at the first customer reply.
- In-process reminder worker runs once per minute and sends at most one localized reminder; it never sends after a reply, opt-out, handoff, closure, or resolution.
- Docker Compose deployment path: the API connects to `db:5432` on the private Compose network, avoiding Windows host-port conflicts with an existing local PostgreSQL service.
- A PII-minimized NDR inbox, webhook route, and optional polling reconciliation worker. Webhook and poll events store only AWB, NDR ID, brand, reason, attempted time, source and local timeline entries—never phone, address, items or courier remarks.

## Day 4 completion update

The webhook/poll reconciliation item is implemented. Polling is intentionally enabled only when `TMS_SYNC_API_KEY` is configured; webhooks can always be received, and the poller remains the recovery path because Dellivery reports dropped webhooks. The worker does not autonomously message customers because this pilot's actual outbound channel is the web chat; Day 5 ops can start or take ownership of an inbox case.

## Evaluation result

The initial deterministic baseline was **239/300 (79.7%)**. After improving Hinglish/Hindi/Tamil address landmark parsing and prepaid/RTO/STOP/off-topic patterns, it reached **279/300 (93.0%)**.

The remaining 21 cases are deliberately retained as known extraction gaps for the structured LLM adapter and regression tests, rather than being hidden by an inflated claim.

## Next increment

- Add customer chat UI connected to a pre-created conversation.
- Add one-reminder scheduling and cancellation once the customer replies or opts out.
- Add webhook ingestion plus polling/reconciliation worker.
- Record evaluation reports and improve multilingual extraction failures.
