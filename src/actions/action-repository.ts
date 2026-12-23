import type { DeliveryAction } from "../domain/actions.js";

export interface ActionRepository {
  createOrGet(action: DeliveryAction): Promise<{ action: DeliveryAction; created: boolean }>;
  listUnknown(): Promise<DeliveryAction[]>;
  incrementAttempts(id: string): Promise<DeliveryAction>;
  markSucceeded(id: string, response: unknown): Promise<DeliveryAction>;
  markUnknown(id: string, error: string): Promise<DeliveryAction>;
  markFailed(id: string, error: string): Promise<DeliveryAction>;
  markPending(id: string): Promise<DeliveryAction>;
}

/** Test double and local development seam. Production will use the PostgreSQL adapter. */
export class InMemoryActionRepository implements ActionRepository {
  private readonly actionsByKey = new Map<string, DeliveryAction>();

  async createOrGet(action: DeliveryAction): Promise<{ action: DeliveryAction; created: boolean }> {
    const existing = this.actionsByKey.get(action.idempotencyKey);
    if (existing) return { action: { ...existing }, created: false };
    this.actionsByKey.set(action.idempotencyKey, { ...action });
    return { action: { ...action }, created: true };
  }

  async listUnknown(): Promise<DeliveryAction[]> {
    return [...this.actionsByKey.values()]
      .filter((action) => action.status === "UNKNOWN")
      .map((action) => ({ ...action }));
  }

  async incrementAttempts(id: string): Promise<DeliveryAction> {
    return this.update(id, (action) => ({ ...action, attempts: action.attempts + 1 }));
  }

  async markSucceeded(id: string, response: unknown): Promise<DeliveryAction> {
    return this.update(id, (action) => ({ ...action, status: "SUCCEEDED", tmsResponse: response, lastError: null }));
  }

  async markUnknown(id: string, error: string): Promise<DeliveryAction> {
    return this.update(id, (action) => ({ ...action, status: "UNKNOWN", lastError: error }));
  }

  async markFailed(id: string, error: string): Promise<DeliveryAction> {
    return this.update(id, (action) => ({ ...action, status: "FAILED", lastError: error }));
  }

  async markPending(id: string): Promise<DeliveryAction> {
    return this.update(id, (action) => ({ ...action, status: "PENDING", lastError: null }));
  }

  private update(id: string, transform: (action: DeliveryAction) => DeliveryAction): DeliveryAction {
    const entry = [...this.actionsByKey.entries()].find(([, action]) => action.id === id);
    if (!entry) throw new Error(`Action ${id} does not exist`);
    const [key, action] = entry;
    const updated = { ...transform(action), updatedAt: new Date() };
    this.actionsByKey.set(key, updated);
    return { ...updated };
  }
}
