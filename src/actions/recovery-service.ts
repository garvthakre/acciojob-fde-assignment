import type { DeliveryAction, DeliveryActionPayload } from "../domain/actions.js";
import { TmsClient } from "../tms/tms-client.js";
import type { ActionRepository } from "./action-repository.js";
import { DeliveryActionService } from "./action-service.js";

type ShipmentEvidenceMatcher = (shipment: Awaited<ReturnType<TmsClient["getShipment"]>>, action: DeliveryAction) => boolean;

/**
 * Resolves the only dangerous failure state: the TMS may have applied a write
 * but dropped its response. Production can provide a TMS-specific matcher as
 * soon as the exact timeline-event shape is confirmed.
 */
export class AmbiguousActionRecoveryService {
  constructor(
    private readonly repository: ActionRepository,
    private readonly actionService: DeliveryActionService,
    private readonly client: TmsClient,
    private readonly shipmentShowsAction: ShipmentEvidenceMatcher
  ) {}

  async reconcile(action: DeliveryAction): Promise<DeliveryAction> {
    if (action.status !== "UNKNOWN") return action;
    const shipment = await this.client.getShipment(action.awb);
    if (this.shipmentShowsAction(shipment, action)) {
      return this.repository.markSucceeded(action.id, { reconciledFromShipment: true, shipment });
    }

    // The original key and exact canonical payload are reused, never replaced.
    await this.repository.markPending(action.id);
    return this.actionService.execute(
      action.awb,
      action.type,
      JSON.parse(action.canonicalPayload) as DeliveryActionPayload
    );
  }
}
