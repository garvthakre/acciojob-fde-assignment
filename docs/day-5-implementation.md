# Day 5 — Structured LLM extraction and operations foundation

## Objective

Improve multilingual, partial and unexpected customer replies without allowing a model to make policy decisions or execute TMS writes.

## Nexus analysis and selective reuse

Nexus demonstrates useful implementation patterns: provider abstraction, strict JSON-mode output, schema validation, encrypted credentials, bounded persistent context, and safe fallbacks. Dellivery reuses only the first three patterns for its customer-message extractor.

Nexus browser/desktop automation, tool registry, shell execution, WhatsApp device control, vector memory, broad execution planner and autonomous replanning are deliberately excluded. They would materially enlarge the attack surface and are unrelated to resolving a delivery safely.

## Decisions made

### Use an LLM as an extractor, never as an orchestrator

**Decision:** The model returns only `intent`, `language`, ISO date, slot and confidence. It cannot call an API, select a TMS endpoint, write a customer reply directly, or bypass confirmation.

**Why:** Dellivery's main risk is an incorrect side effect under failure. Code continues to own STOP, abuse, no-promise policy, pincode checks, delivery-date validation and idempotency.

### Use Groq behind a provider boundary

**Decision:** Use an OpenAI-compatible Groq client behind an `IntentExtractor` interface; a disabled extractor is the default and deterministic parsing remains available.

**Why:** This matches the working Nexus provider pattern while allowing tests and deployments without an LLM key. Provider or parsing failures degrade safely rather than blocking customer support.

### Exclude addresses from LLM prompts

**Decision:** Do not send address-like text to the model. Mask phone numbers, emails and six-digit pincodes in other messages.

**Why:** The client explicitly prohibits customer numbers and addresses in third-party AI logs. Address extraction and pincode verification remain local and deterministic.

### Preserve partial re-attempt input explicitly

**Decision:** Persist a `reattemptDraft` containing date and slot independently. An extracted date-only message can be combined with the next slot-only message before confirmation.

**Why:** Customers commonly split their answer across turns (for example, `25 Dec`, then `evening`). The application must collect missing fields instead of repeatedly asking for the entire request.

## Implemented in this increment

- Groq/OpenAI-compatible structured extractor with JSON-mode and Zod validation.
- PII/address guard before model invocation.
- Disabled-provider fallback that preserves deterministic behavior.
- Persistent partial re-attempt draft support.
- Tests for redaction and disabled-provider behavior.
- Deterministic multi-turn date/slot collection. Common messages such as `25 Dec`, `tommorow`, weekday names, `morning` and `evening` no longer require the model to infer state from an earlier turn.

## Live provider verification

The existing Nexus model setting (`llama-3.3-70b-versatile`) was unavailable to the configured Groq key. The provider model list was checked without printing credentials; `qwen/qwen3.8-27b` was available and selected. A non-PII live extraction of `25 Dec` returned `reattempt`, `2026-12-25`, no slot, and 0.95 confidence. This validates the partial-input use case while code still requests the missing slot and validates the result before confirmation.

## Next increment

- Exercise the live Groq path with non-PII sample messages.
- Add webhook/poll reconciliation and an ops console with human takeover and metrics.
