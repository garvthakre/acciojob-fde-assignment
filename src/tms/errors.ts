export class TmsHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: unknown,
    readonly retryAfterMs?: number
  ) {
    super(message);
    this.name = "TmsHttpError";
  }
}

export class TmsAmbiguousWriteError extends Error {
  constructor(readonly cause: unknown) {
    super("TMS write outcome is unknown; reconcile before issuing a different write.");
    this.name = "TmsAmbiguousWriteError";
  }
}
