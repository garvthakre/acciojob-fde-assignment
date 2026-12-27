# Dellivery NDR Rescue

**An AI-assisted failed-delivery recovery platform for customers and operations teams.**

Dellivery NDR Rescue helps customers resolve a failed delivery in English, Hinglish, Hindi, or Tamil. It provides guided choices for re-attempt, address correction, COD-to-prepaid conversion, RTO confirmation, and opt-out; shows source-attributed shipment facts; and safely records confirmed actions.

The system combines a customer chat experience, a protected operations console, deterministic safety controls, and durable carrier-write recovery. It is built to reduce avoidable RTOs without allowing an AI model to make uncontrolled shipment decisions or invent missing facts.

> **Reviewer demo:** use [`/demo`](/demo) for an interactive, fictional experience. The demo is isolated from production AI, databases, carrier systems, messaging providers, and customer data. It resets when the process restarts.

---

## Table of Contents

- [The problem](#the-problem)
- [What you can try](#what-you-can-try)
- [Built features](#built-features)
- [How the system works](#how-the-system-works)
- [Safety and reliability](#safety-and-reliability)
- [Architecture](#architecture)
- [Routes and interfaces](#routes-and-interfaces)
- [Evaluation and verification](#evaluation-and-verification)
- [Run locally](#run-locally)
- [Configuration](#configuration)
- [Deployment](#deployment)
- [Production status and remaining work](#production-status-and-remaining-work)
- [Repository guide](#repository-guide)
- [Project documentation](#project-documentation)

---

## The problem

A failed delivery creates a high-volume, time-sensitive recovery workflow. Customers need a clear answer to questions such as:

- Can the delivery be attempted again?
- When is the next available slot?
- How can the address be corrected?
- Can COD be changed to prepaid?
- What happens if the customer refuses delivery or wants RTO?
- What attempt reason or product information is actually recorded?

The challenge is not only to answer in natural language. The system must:

- distinguish recorded facts from missing or disputed facts;
- enforce address, date, pincode, slot, and opt-out rules;
- require customer confirmation before changing a shipment;
- prevent duplicate writes when a carrier response is lost;
- reconcile ambiguous updates;
- keep real customer and shipment data protected; and
- measure actual operator interventions and final outcomes separately.

Dellivery NDR Rescue addresses these needs with a deterministic backend policy, grounded shipment evidence, and an AI conversation layer that does not own external actions.

---

## What you can try

| Interface | Purpose | Access |
|---|---|---|
| [`/demo`](/demo) | Guided synthetic customer and operator experience | Public |
| [`/chat/:id`](/chat/example-conversation-id) | Real conversation UI backed by the configured API | Requires an evaluator-created conversation |
| [`/ops`](/ops) | Protected case console and operator actions | Requires `OPS_AUTH_TOKEN` |
| [`/health`](/health) | Process liveness check | Public |
| [`/ready`](/ready) | Database readiness check | Public |

### Recommended reviewer flow

1. Open [`/demo`](/demo).
2. Choose or open a fictional failed-delivery case.
3. Chat naturally to re-attempt delivery, correct an address, switch COD to prepaid, or confirm RTO.
4. Inspect the source-attributed evidence card and missing-fact behavior.
5. Submit a categorical incorrect/missing-event report.
6. Open the synthetic operator view to test takeover and resolution.
7. Review the synthetic metrics and reset the demo.

The demo is deliberately disconnected from the real LLM, PostgreSQL records, TMS, Twilio, Telegram, and delivery webhooks.

---

## Built features

### Customer conversation

- WhatsApp-style customer chat interface.
- English, Hinglish, Hindi, and Tamil support.
- Context-aware follow-up questions.
- Recommended next actions based on conversation state and NDR details.
- Confirmation before mutable carrier actions.
- Clear `STOP` opt-out handling.
- Abuse and prohibited-promise guards.
- PII redaction before AI context and in request logs.

### Failed-delivery actions

- Re-attempt scheduling.
- Address update.
- COD-to-prepaid conversion.
- RTO confirmation.
- Human-hand-off for unresolved or ambiguous cases.
- STOP opt-out with persisted suppression.

### Source-backed shipment evidence

- Recorded attempt time, NDR reason, and product where available.
- Visible source field and case-snapshot read time.
- Attempt times formatted in IST by the server.
- Missing facts labeled as unavailable.
- No inference of courier arrival time from NDR creation time.
- Categorical customer reports for incorrect or missing courier events.
- Reported facts preserved in the shipment timeline for operator review.

### Grounded factual answers

- Shipment-specific questions are classified before evidence selection.
- Answers use an allowlisted TMS snapshot, source-attributed evidence, or saved NDR facts.
- Unsupported or absent facts are disclosed rather than guessed.
- Sensitive timeline details and customer fields are excluded from AI context.
- Ordered-product questions and attempt-time follow-ups use saved NDR facts.
- Factual correctness is evaluated separately from action success.

### Operations console

- Protected case list with status, owner, and reason filters.
- Case search.
- Customer conversation history.
- TMS action ledger.
- Shipment timeline.
- Evidence cards and categorical customer reports.
- Human takeover and case resolution.
- Cohort and outcome information.
- Distinct intervention and outcome metrics.

Successful TMS writes are not presented as delivered shipments. Delivery and RTO totals require authenticated final-outcome events.

### Channel and integration foundations

- Telegram bot with protected demo and reply relay support.
- Twilio WhatsApp/SMS trial demo limited to one configured test recipient.
- Twilio webhook signature validation.
- NDR polling and webhook reconciliation.
- Signed shipment-outcome webhook.
- Pilot cohort assignment for treatment/control measurement.

---

## How the system works

```text
Customer message
      │
      ▼
Intent and language extraction
      │
      ▼
Deterministic safety, eligibility, and policy checks
      │
      ▼
Allowlisted TMS evidence and recorded NDR facts
      │
      ▼
Grounded response or action recommendation
      │
      ▼
Customer confirmation
      │
      ▼
Persist canonical action and idempotency key
      │
      ▼
TMS write-back with retry-safe behavior
      │
      ├── Confirmed: record timeline outcome
      └── Unknown: reconcile against verified shipment events
```

### Responsibility boundary

The backend owns:

- intent state transitions;
- eligibility;
- opt-out and suppression;
- address and slot validation;
- evidence selection;
- confirmation requirements;
- action payloads;
- idempotency;
- external write state;
- reconciliation; and
- escalation to an operator.

The AI assists with language understanding and response composition. It does not decide that an external shipment mutation should happen or invent facts that were not supplied by the system.

### Safe write lifecycle

1. A canonical action payload is persisted.
2. A SHA-256 idempotency key is generated.
3. The TMS write is attempted with the persisted key.
4. `CONFIRMED` writes are recorded as completed.
5. `UNKNOWN` writes are reconciled by an in-process recovery worker.
6. Reconciliation compares verified shipment timeline events and shipment state.
7. The original idempotency key is reused if a retry is required.

This is designed for the failure mode where the TMS succeeds but the HTTP response is lost.

---

## Safety and reliability

- Persistent idempotency for TMS mutations.
- Ambiguous-write recovery against verified TMS events.
- Per-key shared priority rate limiting.
- Reserved capacity for interactive writes.
- STOP handling with immediate local suppression.
- PII/address redaction before AI calls.
- Sensitive data redaction in application logs.
- Pincode serviceability checks.
- IST date and slot rules.
- Sunday exclusion.
- Rejection of unsupported NDR reasons.
- Prohibited-promise filtering for refunds, discounts, and free delivery claims.
- HTTP security headers and route-specific rate limits.
- Protected `/ops` and `/api/ops/*` routes.
- Tenant isolation work and multi-instance coordination are not yet complete; see [Production status](#production-status-and-remaining-work).

---

## Architecture

| Component | Technology and responsibility |
|---|---|
| API server | Fastify 5 with TypeScript |
| Database | PostgreSQL with Drizzle ORM |
| Conversation engine | Deterministic state, intent extraction, evidence selection, and compositional replies |
| AI provider | Optional Groq integration with a disabled-provider fallback |
| Carrier integration | TMS client, canonical action ledger, timeline reconciliation |
| Messaging | Telegram and test-only Twilio adapters |
| Operations UI | Server-rendered HTML/CSS console |
| Customer UI | Server-rendered HTML/CSS chat |
| Synthetic demo | In-memory fictional cases and scripted replies |
| Evaluation | Vitest suite, pilot replay, and factual-QA evaluator |

Key system areas:

- `src/conversations/` — conversation orchestration and state
- `src/ai/` — intent extraction and provider integration
- `src/tms/` — TMS client and write reliability
- `src/actions/` — confirmed action payloads and ledgers
- `src/ingestion/` — NDR polling and reconciliation
- `src/ops/` — operations case and metrics services
- `src/outcomes/` — authenticated final-outcome events
- `src/reminders/` — unanswered-conversation reminders
- `src/channels/` — Telegram and Twilio integrations
- `src/web/` — customer, demo, and operations pages
- `src/eval/` — pilot and factual-QA evaluation
- `src/db/` — PostgreSQL and Drizzle persistence

See [ARCHITECTURE.md](ARCHITECTURE.md) for component boundaries and the safe-write lifecycle.

---

## Routes and interfaces

### Public reviewer and customer routes

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/demo` | Interactive synthetic demo |
| `GET` | `/chat/:id` | Customer conversation page |
| `GET` | `/health` | Liveness |
| `GET` | `/ready` | Database readiness |

### Evaluator API

| Method | Route | Request |
|---|---|---|
| `POST` | `/api/eval/conversations` | `{ "awb": "...", "tms_api_key": "..." }` |
| `POST` | `/api/eval/conversations/:id/messages` | `{ "text": "..." }` |

The message endpoint completes a confirmed TMS action before returning its updated conversation messages.

### Operations

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/ops` | Protected operations console |
| `GET` | `/api/ops/cases` | Filtered operator case list |
| `GET` | `/api/ops/cases/:id` | Case, conversation, and timeline |
| `POST` | `/api/ops/cases/:id/takeover` | Human takeover |
| `POST` | `/api/ops/cases/:id/resolve` | Case resolution |

`/ops` requires `OPS_AUTH_TOKEN` in production.

### Webhooks and channel APIs

- `POST /api/tms/webhooks/ndr-created`
- `POST /api/webhooks/shipment-outcome`
- `POST /api/channels/telegram/webhook`
- `POST /api/channels/twilio/webhook`

Webhook credentials and signatures are verified before processing where configured.

---

## Evaluation and verification

The project includes local pilot replay, a factual-QA evaluator, and a unit-test suite.

| Check | Current result |
|---|---|
| Full multi-turn pilot replay | `300/300` passed |
| Deterministic single-turn parser baseline | `289/300` (`96.3%`) |
| Unit tests | `85` tests across `22` test files passed in the latest validated run |
| TypeScript typecheck | Passing |
| Build | Passing |
| Live TMS sandbox verification | HTTP `200` on the documented sandbox host |

These numbers establish an implementation baseline. They are not evidence of real-world delivery rescue or outcome uplift.

### Evaluation commands

```bash
npm run eval:pilot
npm run eval:factual-qa -- path/to/reviewed-responses.jsonl
npm test
npm run typecheck
npm run build
npm run smoke -- https://your-service.example
```

The factual-QA evaluator reports:

- factual correctness;
- unsupported claims;
- appropriate abstention;
- action success; and
- per-language and per-scenario slices.

Factuality and action success are independent: a successful TMS update does not make an answer correct, and a correct answer does not prove an external action succeeded.

---

## Run locally

### Docker Compose

The recommended local setup starts PostgreSQL, applies migrations, and runs the API.

```bash
cp .env.example .env
# Generate a 32-byte base64 key for ACTION_ENCRYPTION_KEY
docker compose up --build
```

The app runs at:

- Customer demo: `http://localhost:3000/demo`
- Operations console: `http://localhost:3000/ops`
- Health: `http://localhost:3000/health`
- Ready: `http://localhost:3000/ready`

For a customer chat created through the evaluator API:

```text
http://localhost:3000/chat/<conversation-id>
```

### Direct Node.js setup

```bash
npm ci
npm run db:migrate
npm run dev
```

`npm run dev` watches `src/index.ts`.

---

## Configuration

Copy `.env.example` to `.env`, then configure only the services required for your environment.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection URL |
| `TMS_BASE_URL` | TMS sandbox or service base URL |
| `ACTION_ENCRYPTION_KEY` | Base64-encoded 32-byte AES-256-GCM key |
| `LLM_PROVIDER` | `disabled` or `groq` |
| `GROQ_API_KEY` | Groq API credential |
| `GROQ_MODEL` | Groq model name |
| `TMS_SYNC_API_KEY` | Enables NDR polling reconciliation |
| `TMS_WEBHOOK_SECRET` | Verifies NDR webhook requests |
| `OPS_AUTH_TOKEN` | Protects `/ops` and operations APIs |
| `TELEGRAM_BOT_TOKEN` | Enables the Telegram bot |
| `TELEGRAM_WEBHOOK_SECRET` | Verifies Telegram webhook requests |
| `TELEGRAM_ENABLE_DEMO` | Enables the Telegram synthetic demo |
| `TWILIO_DEMO_ENABLED` | Enables the test-only Twilio demo |
| `TWILIO_AUTH_TOKEN` | Validates Twilio webhook signatures |
| `TWILIO_TEST_RECIPIENT` | One allowed test recipient |
| `TWILIO_SENDER_ADDRESS` | Configured Twilio sandbox or trial sender |
| `DELIVERY_OUTCOME_WEBHOOK_SECRET` | Authenticates final carrier outcomes |
| `PUBLIC_BASE_URL` | Public HTTPS URL for webhook registration |
| `NDR_POLL_INTERVAL_MS` | Polling interval; the minimum is `60000` ms |

Never commit `.env` or real credentials.

---

## Deployment

The repository includes:

- a production Node.js Docker image;
- Docker Compose for the app and PostgreSQL;
- CI for typecheck, build, and tests;
- forward migrations under `drizzle/`; and
- startup migration execution in the Docker image.

Baseline deployment requirements:

- run a single API replica while workers and shared in-process limits are active;
- configure `DATABASE_URL`;
- set `ACTION_ENCRYPTION_KEY`;
- set `OPS_AUTH_TOKEN`;
- set `PUBLIC_BASE_URL` only for an HTTPS public deployment;
- apply migrations `0000` through `0010`; and
- keep `/demo` isolated from real services.

The Docker container runs:

```bash
npm run db:migrate && npm start
```

---

## Production status and remaining work

### Implemented foundations

- Customer conversation and synthetic demo
- Grounded multilingual factual replies
- Re-attempt, address, prepaid, RTO, STOP, and human-handoff flows
- Evidence card and categorical dispute reports
- Durable TMS action ledger and ambiguous-write recovery
- Operations case console
- Pilot cohort persistence
- Authenticated final-outcome endpoint
- Telegram and test-only Twilio channels
- NDR polling and reconciliation
- Pilot and unit evaluation

### Not yet a production outreach system

The demo and live TMS sandbox do not prove production customer consent or real-world delivery rescue.

Before production rollout, the owner must provide or approve:

- a verified customer-contact and channel-consent source;
- a production-approved sender and outbound messaging provider;
- approved WhatsApp/SMS templates;
- provider callback semantics and error handling;
- an authoritative carrier/TMS delivery and RTO source;
- an identity provider and tenant authorization model;
- PostgreSQL-backed multi-instance worker coordination;
- retention, purge, and privacy policies;
- an approved 30-minute escalation clock and metric definitions;
- outcome-coverage thresholds and rescue measurement methodology.

Production sends remain disabled until verified recipient provenance and active channel-specific consent are available.

---

## Repository guide

```text
src/
  app.ts                 Fastify application and routes
  ai/                    LLM intent extraction and composition
  channels/              Telegram and Twilio integrations
  conversations/         Conversation orchestration
  db/                    Database client and schema
  demo/                  Isolated synthetic demo state
  eval/                  Pilot and factual-QA evaluators
  ingestion/             NDR polling and reconciliation
  ops/                   Operations case service
  outcomes/              Signed final-outcome ingestion
  tms/                   TMS client and write helpers
  web/                   Customer, demo, and ops pages

tests/                   Vitest unit and integration tests
scripts/                 Evaluation and smoke-test CLIs
drizzle/                 SQL migrations
docs/                    Discovery, implementation, and decision records
data/pilot-pack/         Local synthetic evaluation dataset
```

---

## Project documentation

- [Architecture](ARCHITECTURE.md)
- [Discovery](docs/discovery.md)
- [Day 1 analysis](docs/day-1-analysis.md)
- [Day 2 implementation](docs/day-2-implementation.md)
- [Day 3 implementation](docs/day-3-implementation.md)
- [Day 4 implementation](docs/day-4-implementation.md)
- [Day 5 implementation](docs/day-5-implementation.md)
- [Day 6 hardening](docs/day-6-hardening.md)
- [Decision log](docs/decision-log.md)
