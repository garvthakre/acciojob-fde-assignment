export type NdrEvent = {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: string;
  attempted_at: string;
  payment_mode: string;
  customer?: { preferred_language?: string | null };
  address?: { city?: string };
  items?: Array<{ name?: string }>;
};

export type PaginatedNdrResponse = {
  data?: NdrEvent[];
  ndr?: NdrEvent[];
  events?: NdrEvent[];
  next_page: number | null;
};

export type Shipment = {
  awb: string;
  status?: string;
  timeline?: Array<Record<string, unknown>>;
  [key: string]: unknown;
};
