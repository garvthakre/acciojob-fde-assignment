import type { TmsClient } from "../tms/tms-client.js";
import type { NdrEvent } from "../tms/types.js";
import { NdrInboxRepository } from "./ndr-inbox-repository.js";
import { toNdrInboxRecord } from "./types.js";

export class NdrIngestionService {
  constructor(private readonly inbox: NdrInboxRepository, private readonly client?: TmsClient) {}

  async receiveWebhook(event: NdrEvent): Promise<void> {
    await this.inbox.upsert(toNdrInboxRecord(event), "WEBHOOK");
  }

  /** Poll remains mandatory because the TMS team reports that webhooks can drop. */
  async reconcileOpenNdrs(): Promise<number> {
    if (!this.client) return 0;
    const events = await this.client.listOpenNdrs();
    for (const event of events) await this.inbox.upsert(toNdrInboxRecord(event), "POLL");
    return events.length;
  }
}
