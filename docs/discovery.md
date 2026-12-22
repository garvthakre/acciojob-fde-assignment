# Dellivery NDR Rescue — Discovery Note

## Users and current process

**Customers** receive a delivery attempt that failed because they were unavailable, their address is incomplete, cash was unavailable, or they no longer want the order. They need a short, respectful way to correct the delivery without a phone call, in English, Hinglish, Hindi, or Tamil.

**NDR desk agents** currently work from a spreadsheet and call customers manually. They need one place to see the failed delivery, customer chat, the exact TMS action taken, and a way to take over a difficult case.

**Ops leadership** needs fewer return-to-origin (RTO) shipments, safe courier instructions, and evidence that automation is worth its cost.

Today, an NDR is created after a failed attempt. The 40-person desk calls the customer, records an outcome, then manually updates the TMS. The desk reaches about 35% of customers, often after the courier has already moved the shipment towards RTO. This creates delay, inconsistent notes, and risk of duplicate reschedules.

## Pilot outcome and success metrics

The pilot will contact an NDR customer promptly through a WhatsApp-style web chat, collect one valid delivery outcome, write it safely to the TMS, and surface the complete history to the desk.

Four-week outcome targets from Dellivery are:

- Reduce pilot-brand RTO rate from 31% to below 24%.
- Achieve more than 70% re-attempt success.
- Keep median time from NDR to resolution below two hours.

The console will also report contacted, resolved, rescued percentage, opt-outs, human handoffs, time to resolve, and estimated cost per rescued shipment. A rescued shipment is one with a successfully written re-attempt, corrected address, or prepaid conversion; RTO is tracked separately and is not counted as rescued.

## Scope

The pilot supports five TMS NDR reasons: customer unreachable, address issue, future-delivery request, customer refused, and COD not ready. It can schedule a re-attempt, update an address, switch COD to prepaid, confirm RTO, process STOP, send one reminder, and hand a conversation to an agent.

The service polls the NDR feed and accepts webhook events. It also provides the two exact evaluation endpoints required by the brief. Customer chat and an internal web console are in scope.

## Non-scope for the first release

- Production WhatsApp Business approval and real SMS/voice delivery.
- Refunds, discounts, free-delivery promises, or price negotiation.
- Autonomous resolution after human takeover.
- Brand configuration screens and outbound voice calls; these are later bonus work.
- Replacing the TMS or creating courier routes.

## Critical risks and mitigations

**A successful TMS write may lose its response.** Create and persist an action and its idempotency key before the request. Retry only with the same key; if still uncertain, read the shipment timeline before another attempt.

**The TMS is rate-limited and flaky.** Limit each API key to 30 requests/minute, honour `Retry-After`, use exponential backoff with jitter for transient failures, and prioritise customer-confirmed writes over background sync.

**Wrong address or date harms delivery.** Require all address fields and check pincode serviceability before confirmation. Restrict re-attempts to today through three days ahead in IST, never Sunday, with a valid slot.

**PII or unsafe promises create legal/commercial risk.** Mask names, phones and stored addresses before LLM calls/logging. Code, not the model, detects STOP and blocks discount/refund promises.

**Language quality can fail trust.** Use existing preference where available; otherwise switch language after the customer’s first message. Keep initial messages short and reason-specific.

## Discovery sources and assumptions

This plan is based on the client brief, kick-off transcript, 2,000 seed NDRs, 300 labelled conversations, and the [TMS sandbox documentation](https://d2fx6o52qv8n2b.cloudfront.net/). The brief and pilot-pack README name different sandbox hosts, so the base URL must be configurable. The first release assumes a chat identity is already authorised by the evaluation harness; real WhatsApp authentication is deferred.
