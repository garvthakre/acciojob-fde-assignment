# Day 5 — Structured LLM extraction and operations foundation

## Objective

Improve multilingual, partial and unexpected customer replies without allowing a model to make policy decisions or execute TMS writes.

## Nexus analysis and selective reuse

Nexus demonstrates useful implementation patterns: provider abstraction, strict JSON-mode output, schema validation, encrypted credentials, bounded persistent context, and safe fallbacks. Dellivery reuses only the first three patterns for its customer-message extractor.

Nexus browser/desktop automation, tool registry, shell execution, WhatsApp device control, vector memory, broad execution planner and autonomous replanning are deliberately excluded. They would materially enlarge the attack surface and are unrelated to resolving a delivery safely.

## Decisions made

### Use an LLM as an extractor, never as an orchestrator

**Decision:** The model returns only `intent`, `language`, ISO date, slot and confidence for the extraction step. It cannot call an API, select a TMS endpoint, write a TMS action, or bypass confirmation. Reply generation is a separate constrained step using application-supplied facts and policy.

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

## Production conversation pipeline update

The first outbound message is intentionally deterministic and grounded in trusted TMS fields: brand, first non-sensitive item name, delivery-attempt date, and NDR reason. It does not expose customer name, phone or address.

For every subsequent non-safety message, the pipeline is now: persist inbound message → deterministic STOP/abuse/promise checks → PII gate → AI understanding (language, intent, fields) → backend policy/state transition → AI response composition using only approved facts/options → persist response. The LLM never receives a TMS key, stored address, phone, full shipment object, or permission to write back.

The first supported explanation route is `explain_issue`: a question such as `hii kya hua mujhe hindi m smjhaye` is classified as an explanation request and receives an AI-composed Hinglish reply grounded in the saved NDR reason and trusted brand/product facts.

### Ground shipment questions in read-only TMS facts

Shipment-specific questions use a separate path: classify as `shipment_question` → fetch the shipment by the conversation's AWB through the server-owned TMS client → project only approved fields (status, next-attempt date/window, payment mode, NDR reason/attempt time, brand/product, allowlisted product-item attributes, and timeline event names/timestamps) → ask the LLM to answer from those facts and return the fact IDs it used. Product-item attributes currently recognize common TMS names for product name, brand, manufacturer, description, SKU/code, variant, size, colour, model, category, material, quantity, unit price/currency, weight, and dimensions from `items`, `products`, `item`, or `product` records (including `order.items`/`order.products`). Only scalar values and known variant subfields are projected; values are length-limited and PII-redacted. Unknown item properties are deliberately excluded. The application rejects answers with missing or unknown fact IDs, prohibited claims, or no supporting facts. TMS timeline `detail`, address, phone, and other arbitrary shipment properties are not sent to the model.

Product questions fetch the current shipment and use the same allowlisted product projection, with the saved NDR item name as a fallback if the shipment lookup is unavailable. Product details are supplied as private answer context and are not added to the opening message. High-confidence delivery-attempt-time questions (including short follow-ups such as `kitne baje aaya`) bypass LLM classification and use the persisted NDR timestamp, formatted in IST by the server. Clear shipment fact questions use the TMS lookup if the classifier returns `unknown` or `ask_options`, reducing generic-option fallbacks.

The LLM cannot choose a URL, access credentials, or perform a TMS write. A missing fact yields an explicit “I can't confirm” answer; a TMS lookup failure queues human support. This is intentionally a bounded read capability, not unrestricted tool calling. `LLM_PROVIDER=groq` and `GROQ_API_KEY` must be configured for new-language/question classification and composition; deterministic safety and action handling remain in application code.

## Live provider verification

The existing Nexus model setting (`llama-3.3-70b-versatile`) was unavailable to the configured Groq key. The provider model list was checked without printing credentials; `qwen/qwen3.8-27b` was available and selected. A non-PII live extraction of `25 Dec` returned `reattempt`, `2026-12-25`, no slot, and 0.95 confidence. This validates the partial-input use case while code still requests the missing slot and validates the result before confirmation.

## Next increment

- Exercise the live Groq path with non-PII sample messages.

## Ops-console design

### Define cases from durable data, not browser state

**Decision:** Show both conversation-backed cases and NDR inbox records that have not yet become a chat. Filters use status, owner and reason.

**Why:** Webhooks/polls can discover an NDR before a customer chat exists. Hiding those events makes the console look complete while losing the operational queue.

### Human takeover is a durable ownership transition

**Decision:** Takeover changes owner to `HUMAN`, state to `HUMAN_OWNED`, cancels a pending reminder, and appends a timeline event.

**Why:** Automation must stop deterministically, including after a restart, and an ops user needs a visible audit trail for the handoff.

### Compute metrics from source records

**Decision:** Derive contacted, resolved, rescued, RTO, human-owned and median-resolution-time metrics from conversations and action records rather than maintaining mutable counters.

**Why:** Derived metrics are auditable and do not drift during retry/recovery. A successful re-attempt, address update or prepaid action counts as rescued; RTO does not.

### Treat cost per rescue as a configurable estimate

**Decision:** Calculate estimated cost per rescued shipment as `contacted × configured automation-case cost ÷ rescued`, displayed only as an estimate.

**Why:** The pilot does not receive actual WhatsApp, LLM-invoice, or staff-cost feeds. Pretending to report an exact cost would be misleading; the configuration allows Finance to replace the ₹1.50 pilot assumption with measured cost later.

### Add API log redaction for customer text

**Decision:** Redact `req.body.text` alongside TMS keys and authorization headers.

**Why:** A customer message can contain a phone number or new address. PII masking must cover operational logs as well as LLM prompts.

## Implemented in this increment

- `/ops` responsive internal case list and detail console.
- Filters for status, ownership and failure reason.
- Conversation history, action/timeline detail and durable human takeover.
- Derived metrics for inbox, contacted, resolved, rescued, RTO, human ownership, rescue percentage and median resolution time.
- Request-log redaction for customer-message bodies.
