import { createHash, timingSafeEqual } from "node:crypto";

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/** Constant-time string comparison using fixed-size SHA-256 digests. */
export function timingSafeEqualString(actual: string | undefined, expected: string): boolean {
  if (typeof actual !== "string" || actual.length === 0 || expected.length === 0) return false;
  return timingSafeEqual(digest(actual), digest(expected));
}

export function verifyWebhookSecret(headerValue: string | undefined, expectedSecret: string): boolean {
  return timingSafeEqualString(headerValue, expectedSecret);
}

/** Accepts either `Authorization: Bearer <token>` or HTTP Basic where the password matches `expectedToken`. */
export function verifyOpsAuth(authorizationHeader: string | undefined, expectedToken: string): boolean {
  if (!authorizationHeader || !expectedToken) return false;
  const trimmed = authorizationHeader.trim();
  if (/^Bearer\s+/i.test(trimmed)) {
    const token = trimmed.replace(/^Bearer\s+/i, "").trim();
    return timingSafeEqualString(token, expectedToken);
  }
  if (/^Basic\s+/i.test(trimmed)) {
    const encoded = trimmed.replace(/^Basic\s+/i, "").trim();
    let decoded: string;
    try {
      decoded = Buffer.from(encoded, "base64").toString("utf8");
    } catch {
      return false;
    }
    const separator = decoded.indexOf(":");
    if (separator === -1) return false;
    const password = decoded.slice(separator + 1);
    return timingSafeEqualString(password, expectedToken);
  }
  return false;
}

export class InMemoryIpRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private lastPruneAt = 0;

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now
  ) {}

  allow(key: string): { allowed: boolean; retryAfterSeconds: number } {
    const current = this.now();
    if (current - this.lastPruneAt >= this.windowMs) {
      this.prune(current);
      this.lastPruneAt = current;
    }
    const history = (this.buckets.get(key) ?? []).filter((timestamp) => current - timestamp < this.windowMs);
    if (history.length >= this.maxRequests) {
      const oldest = history[0] ?? current;
      const retryAfterSeconds = Math.max(1, Math.ceil((this.windowMs - (current - oldest)) / 1_000));
      this.buckets.set(key, history);
      return { allowed: false, retryAfterSeconds };
    }
    history.push(current);
    this.buckets.set(key, history);
    return { allowed: true, retryAfterSeconds: 0 };
  }

  private prune(current: number): void {
    for (const [key, timestamps] of this.buckets.entries()) {
      const active = timestamps.filter((timestamp) => current - timestamp < this.windowMs);
      if (active.length === 0) this.buckets.delete(key);
      else this.buckets.set(key, active);
    }
  }
}

export const securityHeaders = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
} as const;
