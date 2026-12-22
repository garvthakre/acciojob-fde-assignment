import { randomUUID } from "node:crypto";
import type { ActionType, DeliveryAction, DeliveryActionPayload } from "../domain/actions.js";
import { canonicalizePayload, createIdempotencyKey } from "../domain/canonicalize.js";
import { TmsAmbiguousWriteError } from "../tms/errors.js";
import { TmsClient } from "../tms/tms-client.js";
import type { ActionRepository } from "./action-repository.js";
import { validateReattempt } from "./validation.js";

const endpointByType = {
  REATEMPT: "reattempt",
  ADDRESS_UPDATE: "address",
  PREPAID: "payment-mode",
  RTO: "rto",
  OPT_OUT: "opt-out"
} as const;

export class DeliveryActionService {
  constructor(
    private readonly repository: ActionRepository,
    private readonly client: TmsClient,
    private readonly now: () => Date = () => new Date()
  ) {}

  async execute(
    awb: string,
    type: ActionType,
    payload: DeliveryActionPayload
  ): Promise<DeliveryAction> {
    if (type === "REATEMPT") validateReattempt(payload as import("../domain/actions.js").ReattemptPayload, this.now());
    const canonicalPayload = canonicalizePayload(payload);
    const idempotencyKey = createIdempotencyKey(awb, type, canonicalPayload);
    const newAction: DeliveryAction = {
      id: randomUUID(),
      awb,
      type,
      canonicalPayload,
      idempotencyKey,
      status: "PENDING",
      attempts: 0,
      tmsResponse: null,
      lastError: null,
      createdAt: this.now(),
      updatedAt: this.now()
    };
    const { action } = await this.repository.createOrGet(newAction);

    // A completed action is safe to return; an UNKNOWN action needs the future reconciliation worker.
    if (action.status === "SUCCEEDED" || action.status === "UNKNOWN") return action;

    await this.repository.incrementAttempts(action.id);
    try {
      const response = await this.client.writeAction(awb, endpointByType[type], payload, idempotencyKey);
      return await this.repository.markSucceeded(action.id, response);
    } catch (error) {
      if (error instanceof TmsAmbiguousWriteError) {
        return this.repository.markUnknown(action.id, error.message);
      }
      return this.repository.markFailed(action.id, error instanceof Error ? error.message : "Unknown TMS error");
    }
  }
}
