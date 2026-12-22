# Architecture

## Purpose

Dellivery NDR Rescue converts a failed-delivery conversation into one safe, auditable TMS outcome: re-attempt, address update, prepaid switch, RTO, opt-out, or human handoff.

## Core principle

The backend owns state, policy and all TMS side effects. An LLM may extract fields and phrase replies, but cannot write to TMS or override safety rules.

## Components

- **React customer chat:** WhatsApp-style browser chat.
- **React ops console:** case list, filters, conversation, timeline, human takeover and metrics.
- **Node/TypeScript API:** evaluation endpoints, chat orchestration, policy checks and console APIs.
- **Worker:** TMS polling, webhook reconciliation, retries, ambiguous-write recovery and reminder scheduling.
- **PostgreSQL:** conversations, messages, action ledger, timeline, opt-outs and metrics source data.
- **TMS client:** authenticated, rate-limited, paginated and idempotent external client.

## Safe action lifecycle

```text
COLLECTING → AWAITING_CONFIRMATION → PENDING_WRITE → SUCCEEDED
                                             ↓
                                          UNKNOWN
                                             ↓
                             shipment read / same-key retry
```

Every mutation receives a persistent idempotency key derived from the AWB, action type and canonical request payload. On an ambiguous response, recovery checks the shipment before any retry. A retry reuses the same key.

## Security and privacy

TMS keys are encrypted at rest and scoped to the conversation. Logs and LLM prompts mask customer name, phone and stored address. `STOP` is handled before model invocation, calls the TMS opt-out endpoint, and prevents all future automation. Backend policy prohibits refund, discount, and free-delivery promises.

## External contracts

The mandatory evaluator calls:

- `POST /api/eval/conversations` with AWB and temporary TMS key.
- `POST /api/eval/conversations/{id}/messages` with one customer message.

The second endpoint completes any approved write-back before returning its messages.
