import type { DeliveryActionPayload } from "../domain/actions.js";
import { TmsAmbiguousWriteError, TmsHttpError } from "./errors.js";
import { PerKeyRateLimiter, sharedTmsRateLimiter, systemSleeper, type RequestPriority, type Sleeper } from "./rate-limiter.js";
import type { NdrEvent, PaginatedNdrResponse, Shipment } from "./types.js";

type FetchLike = typeof fetch;

type TmsClientOptions = {
  baseUrl: string;
  apiKey: string;
  fetchFn?: FetchLike;
  limiter?: PerKeyRateLimiter;
  sleeper?: Sleeper;
  random?: () => number;
  maxAttempts?: number;
  defaultPriority?: RequestPriority;
};

function retryAfterMilliseconds(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1_000);
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

function isRetryable(error: unknown): boolean {
  if (error instanceof TmsHttpError) return error.status === 429 || error.status >= 500;
  return true; // fetch network failures and timeouts have no HTTP response.
}

export class TmsClient {
  private readonly fetchFn: FetchLike;
  private readonly limiter: PerKeyRateLimiter;
  private readonly sleeper: Sleeper;
  private readonly random: () => number;
  private readonly maxAttempts: number;
  private readonly defaultPriority: RequestPriority;

  constructor(private readonly options: TmsClientOptions) {
    this.fetchFn = options.fetchFn ?? fetch;
    this.limiter = options.limiter ?? sharedTmsRateLimiter;
    this.sleeper = options.sleeper ?? systemSleeper;
    this.random = options.random ?? Math.random;
    this.maxAttempts = options.maxAttempts ?? 4;
    this.defaultPriority = options.defaultPriority ?? "high";
  }

  async listOpenNdrs(): Promise<NdrEvent[]> {
    const events: NdrEvent[] = [];
    let page: number | null = 1;
    while (page !== null) {
      const response: PaginatedNdrResponse = await this.request(`/v1/ndr?status=open&page=${page}&per_page=50`, { priority: "background" });
      events.push(...(response.data ?? response.ndr ?? response.events ?? []));
      page = response.next_page;
    }
    return events;
  }

  getNdrByAwb(awb: string): Promise<PaginatedNdrResponse> {
    return this.request(`/v1/ndr?awb=${encodeURIComponent(awb)}`);
  }

  getShipment(awb: string, priority?: RequestPriority): Promise<Shipment> {
    return this.request(`/v1/shipments/${encodeURIComponent(awb)}`, { priority });
  }

  checkPincode(pincode: string): Promise<unknown> {
    return this.request(`/v1/pincodes/${encodeURIComponent(pincode)}`);
  }

  async writeAction(
    awb: string,
    endpoint: "reattempt" | "address" | "payment-mode" | "rto" | "opt-out",
    payload: DeliveryActionPayload,
    idempotencyKey: string
  ): Promise<unknown> {
    try {
      return await this.request(`/v1/shipments/${encodeURIComponent(awb)}/${endpoint}`, {
        method: "POST",
        headers: { "Idempotency-Key": idempotencyKey },
        body: payload
      });
    } catch (error) {
      if (isRetryable(error)) throw new TmsAmbiguousWriteError(error);
      throw error;
    }
  }

  async registerWebhook(url: string): Promise<unknown> {
    return this.request("/v1/webhooks", { method: "POST", body: { url }, priority: "background" });
  }

  private async request<T>(
    path: string,
    options: { method?: "POST"; headers?: Record<string, string>; body?: unknown; priority?: RequestPriority } = {}
  ): Promise<T> {
    let lastError: unknown;
    const priority = options.priority ?? this.defaultPriority;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
      await this.limiter.acquire(this.options.apiKey, priority);
      try {
        const response = await this.fetchFn(new URL(path, this.options.baseUrl), {
          method: options.method ?? "GET",
          headers: {
            Authorization: `Bearer ${this.options.apiKey}`,
            Accept: "application/json",
            ...(options.body === undefined ? {} : { "Content-Type": "application/json" }),
            ...options.headers
          },
          body: options.body === undefined ? undefined : JSON.stringify(options.body)
        });

        const raw = await response.text();
        const body: unknown = raw.length === 0 ? null : JSON.parse(raw);
        if (response.ok) return body as T;

        const error = new TmsHttpError(
          `TMS ${response.status} for ${path}`,
          response.status,
          body,
          retryAfterMilliseconds(response.headers.get("retry-after"))
        );
        if (!isRetryable(error) || attempt === this.maxAttempts) throw error;
        lastError = error;
        await this.backoff(attempt, error.retryAfterMs);
      } catch (error) {
        if (!isRetryable(error) || attempt === this.maxAttempts) throw error;
        lastError = error;
        await this.backoff(attempt, error instanceof TmsHttpError ? error.retryAfterMs : undefined);
      }
    }
    throw lastError;
  }

  private async backoff(attempt: number, retryAfterMs?: number): Promise<void> {
    const exponentialDelay = Math.min(8_000, 250 * 2 ** (attempt - 1));
    const jitter = Math.floor(this.random() * 100);
    await this.sleeper.sleep(retryAfterMs ?? exponentialDelay + jitter);
  }
}
