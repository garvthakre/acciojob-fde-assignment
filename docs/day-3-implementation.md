# Day 3 — Conversation orchestration and evaluator API

## Objective

Build a durable, constrained customer-conversation service and expose the evaluator contract without allowing an LLM to make or execute business decisions.

## Decisions made

### Persist conversation state and messages in PostgreSQL

**Decision:** Store the current state, selected language, pending outcome, customer city, encrypted tenant key and every message in relational tables.

**Why:** The evaluator sends messages in separate HTTP requests. A process-local session would lose the TMS key, the confirmation state, and audit history after a restart. It would also fail the per-shipment timeline requirement.

### Encrypt the transient TMS key

**Decision:** Encrypt `tms_api_key` with AES-256-GCM before saving it to a conversation record. Decrypt it only to construct the TMS client for a request.

**Why:** The key is supplied only at evaluator conversation start, yet later messages still require it. Plaintext storage would make database access an unnecessary credential leak.

### Make safety checks precede all intent parsing

**Decision:** Check STOP, abusive content, prohibited promises and off-topic content before field extraction or any TMS write.

**Why:** STOP must work even if a model is unavailable or misunderstands language. Abuse and off-topic messages must not accidentally become a delivery instruction.

### Keep a deterministic extraction fallback

**Decision:** Implement a small extractor for testable common formats while reserving an LLM adapter for richer multilingual extraction.

**Why:** Deterministic tests exercise date, slot, explicit confirmation and safety flows. The LLM will improve recall but will return validated structured data and remain unable to execute actions.

## Implemented in this increment

- Conversation state types, message model and repository interface.
- PostgreSQL schema/repository for conversations and messages.
- AES-256-GCM secret envelope for tenant keys.
- Deterministic STOP, abuse, no-promise and off-topic guards.
- Language detection for English, Hinglish, Hindi and Tamil scripts.
- Localized reply templates and initial parsing for re-attempt, address, prepaid and RTO.
- Exact evaluator route implementation: conversation creation accepts `awb` and `tms_api_key`; later message calls recover the encrypted key from the saved conversation.
- TMS pincode-serviceability check before an address proposal can reach customer confirmation.

## Next increment

- Run the new migration against a local/deployed PostgreSQL instance.
- Add API integration tests with PostgreSQL and a TMS test double.
- Add a structured LLM extraction adapter behind the deterministic safety/state layer.
- Add reminder and ambiguous-write recovery workers.
