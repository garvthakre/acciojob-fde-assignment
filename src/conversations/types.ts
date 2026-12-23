export const conversationStates = [
  "OPEN",
  "COLLECTING_REATTEMPT",
  "COLLECTING_ADDRESS",
  "AWAITING_CONFIRMATION",
  "PENDING_WRITE",
  "RESOLVED",
  "OPTED_OUT",
  "CLOSED_POLITELY",
  "HUMAN_QUEUE",
  "HUMAN_OWNED"
] as const;

export type ConversationState = (typeof conversationStates)[number];
export type ConversationLanguage = "en" | "hinglish" | "hi" | "ta";
export type NdrReason =
  | "CUSTOMER_NOT_REACHABLE"
  | "ADDRESS_ISSUE"
  | "FUTURE_DELIVERY_REQUESTED"
  | "CUSTOMER_REFUSED"
  | "COD_NOT_READY";

export type PendingOutcome =
  | { type: "REATEMPT"; payload: { date: string; slot: "morning" | "afternoon" | "evening"; note?: string } }
  | { type: "ADDRESS_UPDATE"; payload: { line1: string; landmark: string; city: string; pincode: string } }
  | { type: "PREPAID"; payload: { mode: "prepaid" } }
  | { type: "RTO"; payload: { reason: string } };

export type ReattemptDraft = {
  date: string | null;
  slot: "morning" | "afternoon" | "evening" | null;
};

export type AddressDraft = {
  line1: string | null;
  landmark: string | null;
  city: string | null;
  pincode: string | null;
};

export type Conversation = {
  id: string;
  awb: string;
  brand: string;
  productName: string | null;
  attemptedAt: Date | null;
  reason: NdrReason;
  state: ConversationState;
  language: ConversationLanguage;
  customerCity: string;
  pendingOutcome: PendingOutcome | null;
  reattemptDraft: ReattemptDraft | null;
  addressDraft: AddressDraft | null;
  encryptedTmsKey: string;
  optedOutAt: Date | null;
  owner: "AUTOMATION" | "HUMAN";
  createdAt: Date;
  updatedAt: Date;
};

export type Message = {
  id: string;
  conversationId: string;
  direction: "INBOUND" | "OUTBOUND";
  text: string;
  createdAt: Date;
};
