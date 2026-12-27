import { z } from "zod";

export const shipmentOutcomeEventSchema = z.object({
  source_event_id: z.string().min(1).max(128).regex(/^[A-Za-z0-9._:-]+$/),
  awb: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/),
  ndr_id: z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/),
  outcome: z.enum(["DELIVERED", "RTO"]),
  occurred_at: z.string().datetime({ offset: true })
}).strict();

export type ShipmentOutcomeEvent = z.infer<typeof shipmentOutcomeEventSchema>;
