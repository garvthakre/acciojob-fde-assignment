# Production NDR-to-Outcome Recovery Implementation Plan

**Date**: 2026-12-27 | **Source**: User-provided requirements in this conversation

## Summary

Extend the existing Dellivery NDR recovery service into a safe, measurable production workflow: verify recipient and channel consent; trigger and track outreach with a 30-minute escalation target; ground shipment answers in source-attributed evidence; evaluate multilingual factual Q&A separately from action success; connect an authoritative carrier/TMS outcome source; and report funnel, holdout, incremental rescue, and cost results. Add explainable operator recommendations and production foundations for tenant isolation, retention, multi-instance processing, and opt-out recovery.

The repository already has TMS NDR ingestion, a Twilio test/demo path and a consent-checking messaging adapter, a conversation/ops console, persisted pilot cohorts, and an authenticated final-outcome receiver in the current uncommitted worktree. None of those constitute production customer outreach or prove real-world outcomes. The plan therefore begins with source/provider discovery and deployment of the pending outcome receiver/migrations. Production sends remain disabled until a verified contact/consent source, approved sender, and provider contract pass their gates.

This plan assigns REQ IDs to the user's requirements because no standalone feature-spec file was supplied. Provider names and privacy/identity policy choices remain discovery gates, not assumed facts.

## Technical Context

**Language/Version**: TypeScript 5.8, Node.js (ES modules)
**Primary Dependencies**: Fastify 5, Drizzle ORM, PostgreSQL, Twilio SDK, Zod, Vitest
**Storage**: PostgreSQL; Drizzle schema/migrations under `src/db/` and `drizzle/`
**Testing**: Vitest unit tests, TypeScript typecheck/build, add PostgreSQL-backed integration and failure/restart tests for the new durable workflows
**Target Platform**: Existing Node service; current deployment guidance targets Render and requires one replica until shared coordination is deployed
**Performance Goals**: Eligible NDR to delivered provider status or an operator-visible escalation within 30 wall-clock minutes; do not report a provider API acceptance as delivered
**Constraints**:
- Do not message a customer without verified channel-address provenance and active, channel-specific consent.
- Keep control-cohort cases on the existing desk workflow; do not leak them into automated outreach.
- The backend, not an LLM, owns eligibility, opt-out, evidence selection, recommendations, TMS writes, and escalation policy.
- Do not invent missing shipment facts or represent unverified customer/courier statements as TMS-confirmed facts.
- Persist external side effects before dispatch, deduplicate provider events, and preserve idempotency through retries.
- The configured contact, outbound-message, final-outcome, identity, and retention providers are not known yet. Select them before implementing provider-specific production wiring.
- Current outcome/cohort work is uncommitted and migrations `0009`/`0010` are unapplied; validate and deploy this foundation before depending on its tables or endpoint.

### Planning baseline and assumptions

- The 30-minute clock is provisionally measured from NDR receipt/eligibility time (`ndr_inbox.received_at`) until provider `delivered` status, or until a durable operator escalation is visible. Confirm this in the discovery gate.
- Suggested metric definitions for approval: `contacted` = provider accepted an outbound request; `delivered` = provider callback says delivered; `reached` = customer reply received; `resolved` = supported terminal conversation state; `reattempted` = confirmed TMS re-attempt write; `rescued` = authoritative final delivery after the NDR. Keep these as distinct counts.
- Estimate incremental rescues against the concurrently operated control cohort (or an approved baseline), not by equating successful TMS writes with deliveries. Suppress conclusions when outcome coverage is inadequate.
- Use a provider-neutral interface around the current Twilio adapter. Twilio is a candidate only; the current Sandbox/trial configuration is not production authorization.
- Add channel/carrier integrations only after the NDR-to-customer-to-confirmed-update path passes its reliability and consent gates.
- Data-retention duration, applicable consent rules, and identity-provider choice require an owner-approved decision before production rollout.

## Constitution Check

No standalone `constitution.md` was found. The following checks use existing principles documented in [ARCHITECTURE.md](ARCHITECTURE.md), [docs/day-1-analysis.md](docs/day-1-analysis.md), and [docs/decision-log.md](docs/decision-log.md).

| Principle | Plan check |
|---|---|
| Backend owns policy, state transitions, and side effects; LLM is advisory | **Pass** — eligibility, evidence provenance, action recommendations, escalation, and write-backs remain deterministic backend responsibilities. |
| Confirmed and ambiguous external writes must be durable and idempotent | **Pass** — outbox, provider callbacks, outcome ingestion, and opt-out recovery use durable IDs and replay-safe transitions. |
| Fail closed when authorization, consent, evidence, or provider configuration is absent | **Pass** — no verified recipient/consent means no send; missing facts produce abstention; missing source credentials disable ingestion. |
| Minimize PII and protect secrets | **Pass with gate** — source only the required contact fields, encrypt sensitive content, restrict tenant/operator access, and implement an approved retention/purge policy before production. |
| Preserve control workflow and human authority | **Pass** — control cases stay desk-operated; the cockpit presents explanations and suggestions but requires operator action. |
| Validate before rollout | **Pass** — staged integration, failure, security, and SLA checks precede any live cohort. |

## Applied Guidelines

- No matching migration/transformation guideline applies: this is a feature and production-hardening plan for the existing TypeScript/Fastify/PostgreSQL application, not a framework migration.
- Follow existing repository patterns in [ARCHITECTURE.md](ARCHITECTURE.md): deterministic policy, allowlisted TMS facts, one shared orchestrator, durable action records, and explicit fail-closed configuration.

## Implementation Steps

### Step 1: [Cross-cutting] Close the current foundation and resolve integration contracts

- **Requirements**: REQ-001, REQ-002, REQ-005, REQ-008, REQ-009, REQ-010, REQ-013
- **Design inputs**: User requirements; [docs/discovery.md](docs/discovery.md); [docs/day-1-analysis.md](docs/day-1-analysis.md); [docs/day-6-hardening.md](docs/day-6-hardening.md); [docs/decision-log.md](docs/decision-log.md)
- **Description**: Validate and deploy the current outcome/cohort receiver and migrations; identify contact/consent, outbound, authoritative outcome, identity, and retention sources. Record payloads, delivery guarantees, event IDs, opt-out semantics, and approved operational definitions before provider-specific work starts. No credentials or raw customer PII belong in the plan or checked-in fixtures.

#### Tasks
- [ ] T001 [Plan:1.1] Re-run typecheck, build, and the full test suite for the current uncommitted foundation; review and commit the outcome/cohort migrations and code only under the user's commit preferences, then apply migrations `drizzle/0009_bent_charles_xavier.sql` and `drizzle/0010_zippy_starhawk.sql` in staging.
- [ ] T002 [P] [Plan:1.2] Identify the system of record for verified customer phone/address, channel-specific consent, consent source, recorded time, and revocation; capture a redacted sample contract in `docs/decision-log.md`.
- [ ] T003 [P] [Plan:1.3] Select one production outbound provider/account/sender and document approved WhatsApp/SMS template rules, callback authentication, idempotency behavior, and error/status mapping in `docs/decision-log.md`.
- [ ] T004 [P] [Plan:1.4] Identify the authoritative carrier/TMS source for delivery and RTO, confirm terminal status semantics, stable event IDs, timestamp/timezone, poll/webhook behavior, and authentication; record a redacted contract in `docs/decision-log.md`.
- [ ] T005 [Plan:1.5] Obtain owner approval for the 30-minute clock start, contacted/reached/resolved/reattempted/rescued definitions, outcome-coverage threshold, experiment/baseline method, cost inputs, identity provider, consent policy, and retention duration before implementation gates are lifted.

### Step 2: [Cross-cutting] Add tenant, consent, durable processing, and privacy foundations

- **Requirements**: REQ-001, REQ-002, REQ-009, REQ-010, REQ-011, REQ-012
- **Design inputs**: Approved decisions from Step 1; current PostgreSQL/Drizzle schema; existing `src/security/`, `src/db/`, and delivery-action patterns
- **Description**: Introduce tenant-scoped operator access, verified contact/consent records, a durable outbound/job ledger, retention controls, shared worker coordination, and opt-out synchronization recovery. Keep external sends disabled until the source/provider gates are satisfied.

#### Tasks
- [ ] T006 [Plan:2.1] Add the selected identity-provider integration and operator/role records in `src/security/` and `src/db/schema.ts`; scope ops APIs and records by authenticated tenant/operator, with a forward-only migration under `drizzle/`.
- [ ] T007 [Plan:2.1] Add authorization and tenant-isolation tests for every `src/app.ts` `/api/ops/*` route and repository query; verify one tenant cannot list, read, mutate, or search another tenant's cases.
- [ ] T008 [Plan:2.2] Add a tenant-scoped verified-contact/consent repository with channel, normalized address reference, source record, status, recorded/revoked timestamps, and validation; deny sends for absent, stale, revoked, or mismatched consent.
- [ ] T009 [Plan:2.3] Add a PostgreSQL-backed outreach outbox and state transitions (`PENDING`, `SENDING`, `ACCEPTED`, `DELIVERED`, `FAILED`, `ESCALATED`) with unique NDR/channel idempotency and provider message IDs in `src/db/schema.ts` and `src/outreach/`.
- [ ] T010 [Plan:2.4] Encrypt or otherwise protect retained message/contact fields and implement the approved configurable retention/purge workflow in `src/db/` and `src/security/`; keep immutable non-PII audit references needed for compliance.
- [ ] T011 [Plan:2.5] Move interval workers and shared per-key rate limiting to durable PostgreSQL coordination/leases in `src/workers/` and `src/tms/`; make jobs recoverable after process restart and safe across multiple replicas.
- [ ] T012 [Plan:2.6] Add durable failed opt-out synchronization retry/reconciliation and operator alerting using the existing action idempotency key; preserve the local no-further-messages block immediately on STOP even while TMS synchronization is pending.

### Step 3: [US1] Trigger eligible outreach and meet the 30-minute escalation target

- **Requirements**: REQ-001, REQ-002, REQ-007, REQ-008
- **Design inputs**: Approved contact, consent, and outbound-provider contracts from Step 1; outbox and shared worker foundations from Step 2; existing TMS ingestion, `EvaluationService`, and `TwilioMessagingAdapter`
- **Description**: Automatically enqueue outreach for new eligible treatment NDRs, send only through the selected approved provider, persist delivery callbacks, and expose escalation before the agreed 30-minute deadline. Control, opt-out, ineligible, or unverified records never send.

#### Tasks
- [ ] T013 [US1] [Plan:3.1] Implement an eligibility service in `src/outreach/eligibility-service.ts` that requires a newly ingested NDR, treatment cohort, verified contact, active channel-specific consent, supported reason, and no opt-out/suppression; add tests proving each missing/negative condition fails closed.
- [ ] T014 [US1] [Plan:3.2] Implement the provider-neutral send worker in `src/outreach/outreach-worker.ts`; adapt the selected provider (reuse `src/channels/twilio-messaging.ts` only if Twilio is selected), enforce approved template/window rules, persist provider acceptance, and use an idempotency key per NDR/channel.
- [ ] T015 [US1] [Plan:3.2] Add an authenticated provider status-callback route in `src/app.ts` and `src/outreach/`; validate provider signatures, deduplicate callback IDs, persist delivered/failed/undelivered transitions, and never treat API acceptance as delivery.
- [ ] T016 [US1] [Plan:3.3] Implement a durable deadline monitor and escalation service in `src/outreach/` and surface failed/no-callback cases in `src/ops/ops-service.ts` and `src/web/ops-console-page.ts`; test immediate permanent failures and the 30-minute timeout using a controllable clock.

### Step 4: [US2] Present source-backed evidence and capture customer disputes

- **Requirements**: REQ-003, REQ-007
- **Design inputs**: Approved TMS/carrier data contracts; NDR ingestion and allowlisted shipment snapshot in `src/conversations/orchestrator.ts`; existing chat and ops pages
- **Description**: Build a compact evidence card that distinguishes recorded facts from absent or disputed information. Display attempt timestamp, NDR reason, and product detail only when available, with a visible source and recorded time. Provide a customer report path for incorrect/missing courier events and an auditable operator review.

#### Tasks
- [x] T017 [US2] [Plan:4.1] Define typed evidence facts and provenance in `src/eval/evidence.ts`; map only allowlisted NDR fields, record when the case snapshot was checked (not a courier-event time), and preserve absent/unsafe values as unavailable.
- [x] T018 [US2] [Plan:4.2] Add a customer evidence endpoint and render the source-attributed card in chat; display the recorded attempt in IST, identify the snapshot-check time separately, and do not infer a courier arrival time from NDR creation time.
- [x] T019 [US2] [Plan:4.2] Add a categorical customer incorrect/missing-event report and persist the referenced fact and review status in the shipment timeline; show reports in ops without free text or overwriting the source event.

### Step 5: [US3] Evaluate multilingual factual Q&A separately from action success

- **Requirements**: REQ-004
- **Design inputs**: Existing English/Hindi/Hinglish/Tamil conversation pipeline; existing `tests/conversation-orchestrator.test.ts`; pilot-pack privacy constraints
- **Description**: Build a PII-free gold set focused on realistic factual questions, missing facts, disputes, and follow-ups, then score answer factuality, unsupported claims, abstention, and action success independently.

#### Tasks
- [x] T020 [US3] [Plan:5.1] Create a synthetic, source-annotated Q&A starter set in `tests/fixtures/factual-qa-gold.jsonl` covering English, Hindi, Hinglish, Tamil, follow-ups such as “kitne baje aaya?”, missing facts, and customer disputes; exclude real contact data.
- [x] T021 [US3] [Plan:5.2] Add a scorer and CLI in `src/eval/factual-qa-evaluator.ts` and `scripts/evaluate-factual-qa.ts` that report factual correctness, unsupported-claim rate, appropriate abstention, per-language/per-scenario slices, and optional action success independently.
- [x] T022 [US3] [Plan:5.3] Add regression tests for evidence IDs, source attribution, absent facts, unsupported citations, abstention, disputed events, and follow-up scenarios; fail the evaluation CLI release gate when reviewer annotations identify unsupported claims.

### Step 6: [US4] Connect terminal outcomes and calculate the recovery experiment

- **Requirements**: REQ-005, REQ-013
- **Design inputs**: Confirmed authoritative source contract from T004; current `src/outcomes/` receiver and `DELIVERY_OUTCOME_WEBHOOK_SECRET`; persisted 90/10 treatment/control assignment
- **Description**: Connect a real carrier/TMS event source to the existing receiver (or add a source adapter), capture delivery funnel events, and report actual outcome and cost measures with explicit denominators and coverage. Do not claim causal lift until source coverage and experiment execution support it.

#### Tasks
- [ ] T023 [US4] [Plan:6.1] Implement the selected carrier/TMS outcome adapter in `src/outcomes/` using authenticated webhooks or a paginated poller; normalize only authoritative terminal DELIVERED/RTO events and preserve source event ID, source timestamp, AWB, and NDR ID.
- [ ] T024 [US4] [Plan:6.2] Persist outbound accepted/delivered, customer reply, conversation terminal state, confirmed TMS re-attempt, final shipment outcome, and approved cost-input events with deduplication and tenant/cohort linkage.
- [ ] T025 [US4] [Plan:6.2] Implement cohort analysis with assigned treatment/control denominators, distinct-shipment outcomes, event coverage, an approved baseline/holdout calculation, incremental rescues, and cost per incremental rescue; suppress lift/cost conclusions when coverage or sample requirements fail.
- [ ] T026 [US4] [Plan:6.3] Update `src/ops/metrics.ts`, `src/ops/ops-service.ts`, and `src/web/ops-console-page.ts` to show contacted, delivered, reached, resolved, reattempted, rescued, RTO, control/treatment comparison, coverage, and incremental cost with definitions and data timestamps.

### Step 7: [US5] Add explainable next-best actions and operator prioritization

- **Requirements**: REQ-006, REQ-007
- **Design inputs**: Validated reason/outcome evidence; current `src/ops/ops-service.ts` and `src/web/ops-console-page.ts`; approved 30-minute SLA
- **Description**: Use deterministic rules first. Rank cases using time remaining, failed contact, missing/disputed evidence, and unresolved customer intent; display a specific recommendation and its rule-based explanation. The operator remains responsible for taking an action.

#### Tasks
- [ ] T027 [US5] [Plan:7.1] Add a versioned rule table/service in `src/ops/next-best-action.ts` mapping NDR reason, contact state, evidence state, customer intent, and supported historical outcomes to an allowed recommendation plus explanation code.
- [ ] T028 [US5] [Plan:7.2] Add a deterministic priority score in `src/ops/ops-service.ts` using SLA time remaining, failed/no contact, missing/disputed evidence, and unresolved intent; test stable ordering and tie-breaking without model inference.
- [ ] T029 [US5] [Plan:7.3] Render case priority, recommended next action, rationale, and a suggested reply in `src/web/ops-console-page.ts`; require operator confirmation for sends, TMS changes, and case resolution.

### Step 8: [US6] Expand integrations and release only after production gates pass

- **Requirements**: REQ-008, REQ-009, REQ-010, REQ-011, REQ-012, REQ-013
- **Design inputs**: Completed core workflow, measured pilot results, provider contracts, identity/retention decisions, and deployment guidance in [README.md](README.md)
- **Description**: Add additional channels/carriers only when there is a concrete provider contract and the primary flow passes consent, delivery, outcome, quality, and recovery gates. Validate tenant isolation, retention, opt-out recovery, and multi-instance operation before increasing traffic.

#### Tasks
- [ ] T030 [US6] [Plan:8.1] Add the next approved channel adapter under `src/channels/` only after the first channel passes its production acceptance gate; reuse the same eligibility, consent, outbox, callback, opt-out, and metrics interfaces.
- [ ] T031 [US6] [Plan:8.1] Add any additional carrier adapter under `src/outcomes/` only after documenting its authoritative terminal-status contract; run contract tests against redacted fixtures and preserve source provenance.
- [ ] T032 [Plan:8.2] Add PostgreSQL-backed integration tests for tenant isolation, consent revocation races, callback replay, queue recovery, opt-out retry, retention purge, and source-event idempotency.
- [ ] T033 [US6] [Plan:8.2] Run restart, multi-replica, TMS rate-limit, provider callback loss/replay, and 30-minute escalation tests; keep single-replica deployment until shared worker/rate-limit correctness passes.
- [ ] T034 [US6] [Plan:8.2] Run a consented staging cohort, verify provider delivery receipts and authoritative outcomes, review multilingual Q&A scores and outcome coverage, document rollback/kill-switch steps, then request explicit approval before gradual production traffic.
- [x] T035 [Plan:8.3] Add a public, resettable reviewer sandbox using synthetic in-memory cases and scripted replies; keep all real `/ops` routes authenticated and never invoke TMS, messaging providers, or the production AI pipeline from the demo.

## Project Structure

```text
src/
  app.ts
  security/                 # selected operator identity, authorization, tenant scope
  outreach/                 # eligibility, consent lookup, outbox, provider callbacks, SLA escalation
  outcomes/                 # current outcome receiver plus selected carrier/TMS adapter
  conversations/            # typed source-attributed shipment evidence and Q&A
  ops/                      # experiment metrics, next-best-action rules, prioritization
  workers/                  # durable leases/queue processing
  channels/                 # approved outbound adapters
  demo/                     # isolated synthetic reviewer sandbox
  db/schema.ts              # tenant, consent, outbox, evidence, and event persistence
drizzle/                    # forward-only PostgreSQL migrations
scripts/
  evaluate-factual-qa.ts
tests/
  fixtures/factual-qa-gold.jsonl
  ...                       # unit, provider contract, and PostgreSQL integration tests
plan.md
research.md
checkpoints/
  spec-to-plan.yaml
  plan-to-tasks.yaml
```

## Validation and release gates

- **Safety**: No message is sent without matching verified contact provenance and active channel consent; revoked consent, STOP, control cohort, unsupported NDR, and missing provider configuration all fail closed.
- **SLA**: A provider-delivered callback or visible escalation occurs within 30 wall-clock minutes from the approved start timestamp; queued/accepted is not counted as delivered.
- **Evidence**: Attempt time, reason, and product details each display their source and timestamp when available; absent details are explicitly unknown; disputed details remain flagged until source review.
- **Q&A evaluation**: Reports factual correctness, unsupported claims, abstention, and action-success independently, by language and follow-up type; no unsupported claim may be hidden by an aggregate action score.
- **Experiment**: Treatment/control denominators use assigned shipments; outcomes are authoritative and deduplicated; report outcome coverage; suppress incremental rescue and cost conclusions below the approved coverage/sample gate.
- **Operations/security**: Cross-tenant negative tests pass; retention purge and opt-out recovery are audited; queue workers survive restart and multi-instance execution; no secrets or unneeded PII appear in logs.
- **Rollout**: Provider/source credentials and legal/consent approval are verified in secret storage; staging passes first; production starts with an explicitly approved limited cohort and kill switch.

## Open decisions and blockers

1. Contact/consent system of record and verified matching key are not identified.
2. Production outbound provider, approved sender, channel, and template/account status are not identified. Twilio is only a candidate; the existing sandbox is not production outreach.
3. Authoritative carrier/TMS final-outcome system and its event/status contract are not identified.
4. Operator identity provider and tenant ownership model are not selected.
5. Consent/legal policy, retention duration, and purge exceptions need owner approval.
6. Confirm the 30-minute clock start and funnel definitions, source coverage threshold, minimum experiment sample/analysis method, and cost inputs before reporting causal or unit-cost conclusions.

These are explicit gates in Step 1, not reasons to guess providers or enable live sends.

## Requirement Mapping

| REQ ID | Description | Plan Items | Implementation Evidence |
|---|---|---|---|
| REQ-001 | Use verified contact data and active channel-specific consent for eligible outreach. | 1.2, 1.5, 2.2, 3.1 | `src/outreach/eligibility-service.ts`, contact/consent repository, deny-path tests |
| REQ-002 | Trigger outreach automatically, track actual delivery, and escalate within 30 minutes. | 1.3, 1.5, 2.3, 2.5, 3.1, 3.2, 3.3 | Outbox, provider callbacks, durable SLA monitor, ops escalation |
| REQ-003 | Show shipment facts with sources and capture disputed/missing events without presenting unknowns as fact. | 4.1, 4.2 | Evidence fact contract, customer evidence card, dispute record, operator review |
| REQ-004 | Evaluate multilingual factual Q&A and follow-ups separately for correctness, unsupported claims, abstention, and action success. | 5.1, 5.2, 5.3 | `tests/fixtures/factual-qa-gold.jsonl`, `scripts/evaluate-factual-qa.ts`, regression gates |
| REQ-005 | Measure the recovery funnel and compare actual rescue/cost against holdout or baseline. | 1.5, 6.2, 6.3 | Cohort event ledger, `src/ops/metrics.ts`, coverage-qualified experiment dashboard |
| REQ-006 | Recommend a transparent next-best action based on NDR reason and outcome history. | 7.1, 7.3 | `src/ops/next-best-action.ts`, displayed explanation code/rationale |
| REQ-007 | Prioritize operator work by SLA, contact failure, evidence, and unresolved intent while keeping decisions human-controlled. | 3.3, 4.2, 7.2, 7.3 | Ops priority score, escalation queue, operator-confirmed actions |
| REQ-008 | Add channels/carriers only after the primary flow is reliable. | 1.3, 3.1, 8.1 | Provider-neutral adapters and explicit rollout gate |
| REQ-009 | Provide individual operator roles and tenant isolation. | 2.1, 8.2 | Identity integration, tenant-scoped queries, cross-tenant integration tests |
| REQ-010 | Protect sensitive records and enforce approved retention/purge. | 1.5, 2.2, 2.4, 8.2 | Encrypted/minimized storage, retention worker, purge tests |
| REQ-011 | Coordinate workers and rate limits across multiple replicas. | 2.5, 8.2 | PostgreSQL leases/queue and shared limiter, multi-replica tests |
| REQ-012 | Retry and alert on failed opt-out sync without allowing further customer outreach. | 2.3, 2.6, 8.2 | Durable opt-out sync job, same-key recovery, immediate messaging suppression, alert |
| REQ-013 | Connect an authenticated authoritative carrier/TMS terminal-outcome source. | 1.4, 6.1, 6.2, 6.3 | Source adapter, normalized idempotent outcome events, source-backed dashboard |
| REQ-014 | Let reviewers interact with the demo without unauthenticated access to real ops data or actions. | 8.3 | Public `/demo` UI and API backed only by resettable synthetic in-memory state |

