export const actionTypes = ["REATEMPT", "ADDRESS_UPDATE", "PREPAID", "RTO", "OPT_OUT"] as const;
export type ActionType = (typeof actionTypes)[number];

export const actionStatuses = ["PENDING", "SUCCEEDED", "UNKNOWN", "FAILED"] as const;
export type ActionStatus = (typeof actionStatuses)[number];

export type ReattemptPayload = {
  date: string;
  slot: "morning" | "afternoon" | "evening";
  note?: string;
};

export type AddressPayload = {
  line1: string;
  landmark: string;
  city: string;
  pincode: string;
};

export type PrepaidPayload = { mode: "prepaid" };
export type RtoPayload = { reason: string };
export type OptOutPayload = Record<string, never>;

export type DeliveryActionPayload =
  | ReattemptPayload
  | AddressPayload
  | PrepaidPayload
  | RtoPayload
  | OptOutPayload;

export type DeliveryAction = {
  id: string;
  awb: string;
  type: ActionType;
  canonicalPayload: string;
  idempotencyKey: string;
  status: ActionStatus;
  attempts: number;
  tmsResponse: unknown | null;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
};
