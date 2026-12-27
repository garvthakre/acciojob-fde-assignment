# Planning Research and Integration Decisions

**Date**: 2026-12-26
**Purpose**: Record facts and unresolved selections that affect the implementation plan.

## Existing repository evidence

- The service is TypeScript/Fastify with PostgreSQL/Drizzle, a TMS client, a Twilio SDK dependency, and Vitest tests (`package.json`, `ARCHITECTURE.md`).
- NDR ingestion currently receives webhooks/polls but intentionally stores only non-PII NDR fields; it does not provide a verified customer phone and channel-specific consent (`src/ingestion/types.ts`, `docs/day-6-hardening.md`).
- A Twilio messaging adapter validates E.164 recipients, active consent evidence, templates, and WhatsApp service windows, but the live Twilio demo is test-recipient-only and not a production outbox (`src/channels/twilio-messaging.ts`, `README.md`).
- The current uncommitted workspace contains the authenticated/idempotent shipment-outcome receiver and treatment/control cohort work. No authoritative carrier/TMS outcome source is connected, and migrations `0009`/`0010` are pending.
- Existing operations workers and TMS rate limiter are process-local; existing documentation requires one replica until shared coordination is built.
- Existing architecture principles keep policy and side effects deterministic in backend code and restrict LLM use to advisory extraction/composition.

## Decisions for the implementation plan

| Topic | Decision | Rationale / alternatives |
|---|---|---|
| Contact and consent provider | **Not selected; discovery gate in plan item 1.2.** Require verified address provenance, channel, consent source, recorded time, and revocation state before sending. | No configured system or approved customer data contract was supplied. Do not infer consent from an NDR, prior inbound sandbox message, or mere presence of a phone number. |
| Outbound provider | **Not selected; discovery gate in plan item 1.3.** Use the existing adapter boundary and select one approved provider/sender before production work. | Twilio is present in the repository, but the current WhatsApp Sandbox/trial sender is not proof of production approval or lawful outreach. |
| Final outcome source | **Not selected; discovery gate in plan item 1.4.** Integrate only terminal statuses from the carrier/TMS system of record, preserving provider event identity and source time. | The endpoint receiver exists in current worktree, but no upstream source contract or feed is connected. |
| SLA start | **Proposed default: NDR ingestion/eligibility `received_at`; owner approval required in plan item 1.5.** | TMS `attempted_at` records the courier attempt, not when this service received actionable data. Starting at ingestion is measurable and within this service's control. |
| Reached and rescued semantics | **Proposed definitions in `plan.md`; owner approval required.** Keep provider-delivered and customer-replied distinct; count rescued only from authoritative final shipment outcome. | A TMS write or provider acceptance alone does not establish a reached customer or successful delivery. |
| Identity provider and retention | **Not selected; owner decisions required in plan items 1.5 and 2.1/2.4.** | No existing identity integration or approved retention duration was found. Do not invent a legal retention period or authentication vendor. |
| Expansion order | **One production channel and one authoritative outcome source first; expand only after acceptance gates pass.** | Reduces integration complexity and makes pilot evidence interpretable. |

## Applied guidelines

No framework migration guideline applies to this feature implementation plan. The plan follows existing repository architecture and safety decisions instead.

