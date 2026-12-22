# Dellivery NDR Rescue

An AI-assisted, WhatsApp-style recovery flow for failed Dellivery deliveries (NDRs). It will help customers choose a valid re-attempt, correct an address, switch COD to prepaid, or confirm RTO—then safely write the result to the TMS.

## Current status

Day 1 discovery and architecture are complete. Application implementation has not started yet.

## The problem

Around 18% of cash-on-delivery deliveries fail on the first attempt. Dellivery's NDR desk currently calls customers manually, which is slow and can result in avoidable return-to-origin (RTO) shipments.

The system will provide:

- A multilingual customer chat experience for English, Hinglish, Hindi and Tamil.
- Safe TMS write-backs for re-attempts, address updates, prepaid conversion, RTO and opt-out.
- An operations console for conversations, timelines, human takeover and metrics.
- Deterministic safety controls for PII, STOP, abusive content, pincode validation and no refund/discount promises.

## Project documents

- [Discovery note](docs/discovery.md) — users, scope, metrics and risks.
- [Day 1 analysis and plan](docs/day-1-analysis.md) — dataset findings, TMS contract, design and acceptance gates.
- [Day 2 implementation](docs/day-2-implementation.md) — TMS reliability choices, action ledger and verification.
- [Day 3 implementation](docs/day-3-implementation.md) — conversation-state, evaluator API and safety decisions.
- [Day 4 implementation](docs/day-4-implementation.md) — local evaluation, customer chat, and reminder decisions.
- [Architecture](ARCHITECTURE.md) — intended components and safe-write lifecycle.
- [Decision log](docs/decision-log.md) — decisions and reasons.

## Primary engineering principle

TMS mutations must remain correct when a successful TMS write loses its response. The backend will persist an idempotency key before each write, reuse it for every retry, and reconcile ambiguous outcomes from the shipment timeline before attempting further work.

## Delivery order

1. Reliable TMS client and durable action ledger.
2. Deterministic conversation state machine and evaluator endpoints.
3. Customer chat, ingestion, reminders and evaluation harness.
4. Ops console, metrics, deployment and release hardening.

## Local startup

The preferred local startup command is `docker compose up --build`. It runs the API and PostgreSQL on a private Docker network, so the application does not depend on a host PostgreSQL port being free or correctly routed. Copy `.env.example` to `.env`, replace `ACTION_ENCRYPTION_KEY` with a generated 32-byte base64 key, then open `http://localhost:3000/health`.
