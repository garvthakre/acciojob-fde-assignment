# Day 1 analysis and delivery plan

## Evidence collected

### Dataset and test coverage

The pilot pack contains 2,000 NDR seed events and 300 labelled conversations. The events are concentrated in five flows: `CUSTOMER_NOT_REACHABLE` (757), `ADDRESS_ISSUE` (462), `FUTURE_DELIVERY_REQUESTED` (270), `CUSTOMER_REFUSED` (266), and `COD_NOT_READY` (245).

The labelled conversations cover English (94), Hinglish (88), Hindi (69), and Tamil (49). Gold outcomes include re-attempt (97), address update (55), prepaid (31), RTO (26), no reply (21), polite close for abuse (20), redirect from off-topic (18), no-promise (17), and opt-out (15). Eleven address conversations deliberately submit an invalid pincode before correcting it.

Implication: the first implementation must be a constrained state machine with tested edge-case rules. A free-form chatbot alone will not pass reliably.

### TMS contract

Authentication is `Authorization: Bearer <key>`. The key comes with the initial evaluation request and must be encrypted at rest against the conversation; later evaluation messages do not include it.

| Concern | Required handling |
|---|---|
| NDR feed | Poll `GET /v1/ndr` using `status`, `page`, and `per_page=50`; stop at `next_page: null`. Register webhook too, but retain polling because events can drop. |
| Limits | A maximum of 30 requests/minute/key. Respect `429 Retry-After`; reserve capacity for interactive writes. |
| Transient failures | Retry only timeout/network/5xx responses with exponential backoff and jitter. Do not retry validation 4xx responses. |
| Writes | Send `Idempotency-Key` on every write and persist the action before calling TMS. |
| Date rule | Calculate in IST; allow today through +3 calendar days, excluding Sunday; allow only morning, afternoon, evening. |
| Address | Require line 1, landmark, city, and pincode; check `/v1/pincodes/{pincode}` before the address write. |

## Product behavior by reason

| NDR reason | Opening goal | Valid final action |
|---|---|---|
| Customer unreachable | Ask whether the order is wanted and a preferred delivery time. | Re-attempt, RTO, or human handoff. |
| Future delivery requested | Collect a valid date and slot. | Re-attempt. |
| Address issue | Collect house/flat, landmark, city and pincode. | Address update after serviceability check. |
| COD not ready | Offer payment-mode change; do not offer a discount. | Prepaid, re-attempt, RTO, or handoff. |
| Customer refused | Respect refusal; offer confirmation rather than arguing. | RTO. |

Global rules: `STOP` is checked before the LLM and produces exactly one opt-out confirmation, then no further automation. Abuse ends politely without write-back. Off-topic turns are redirected. Requests for discounts/refunds receive no promise and are redirected to supported choices.

## System design

```text
TMS webhook + scheduled poller
             ↓
        NDR ingestion service
             ↓
 PostgreSQL ← conversation orchestrator → LLM adapter
     ↓                 ↓
 action ledger       customer chat API
     ↓                 ↓
 TMS client       React customer chat / ops console
```

The LLM returns a strict, validated intent object; it cannot select an API endpoint or write to TMS. The orchestrator owns conversation state, policy, confirmation and side effects.

### Minimum persistent records

- `shipments`: AWB, brand, current TMS status, minimal masked display data.
- `conversations`: status, language, ownership, encrypted TMS key reference, timestamps.
- `messages`: speaker, text protected at rest, masked log rendering.
- `delivery_actions`: AWB, type, canonical payload hash, idempotency key, status, attempts, result/error.
- `shipment_timeline_events`: local event type, related action, timestamp, safe metadata.
- `opt_outs`: AWB/customer identity reference, source, timestamp.
- `reminders`: due time, sent status.

### Safe write protocol

1. Validate fields and ask for explicit confirmation.
2. In one database transaction, save `PENDING` action, canonical payload and idempotency key.
3. Submit to TMS using that exact key.
4. Mark `SUCCEEDED` only from a confirmed response or shipment-timeline evidence.
5. On ambiguous result, mark `UNKNOWN`, queue recovery, inspect shipment, then retry only with the same key if not applied.
6. Append all local and TMS outcomes to the timeline.

## Day-by-day implementation order

### Day 2 — Reliability core

Create the database schema, TMS client, per-key limiter, pagination, retry policy, idempotent action ledger, timeline reader, and failure tests. Do not build UI before the lost-response case is proven safe.

### Day 3 — Conversation service

Implement state transitions, language/intent extraction, deterministic safety checks, confirmation messages, the two evaluator endpoints, and all five reason flows.

### Day 4 — Customer delivery surface

Build the chat UI, NDR ingestion poller/webhook, one-reminder worker, and a local evaluator that replays the 300 labelled cases.

### Day 5 — Operations surface

Build list/filter/detail views, human takeover, metrics, and clear per-shipment timeline rendering.

### Day 6 — Hardening and release

Run all conversation cases, test rate limits and response-loss scenarios, complete README/architecture documentation, deploy, and manually check the live evaluation endpoints.

## Acceptance gate before Day 2 is complete

- An action survives a process restart and does not double-write.
- A lost write response never leads to a new idempotency key.
- A 429 delays work without blocking customer writes.
- Invalid pincode and Sunday dates are rejected before write-back.
- STOP prevents the LLM and every future outbound message.
