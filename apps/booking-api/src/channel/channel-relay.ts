import type { DeliveryResult, Db, OutboxRow } from '@repo/server-kit';
import { OutboxRelay } from '@repo/server-kit';
import { EVENT_ID_HEADER, SIGNATURE_HEADER, sign } from './signature.js';

export interface ChannelRelayOptions {
  url: string;
  secret: string;
  batchSize: number;
  maxAttempts: number;
  timeoutMs?: number;
}

/** Posts outbox events to the channel manager as an HMAC-signed envelope. Called outside any transaction. */
export class ChannelRelay extends OutboxRelay {
  constructor(
    jobsDb: Db,
    private readonly cfg: ChannelRelayOptions,
  ) {
    super(jobsDb, { batchSize: cfg.batchSize, maxAttempts: cfg.maxAttempts });
  }

  protected async deliver(event: OutboxRow): Promise<DeliveryResult> {
    const body = JSON.stringify({
      id: event.id,
      type: event.type,
      occurredAt: event.createdAt.toISOString(),
      orgId: event.orgId,
      aggregateType: event.aggregateType,
      aggregateId: event.aggregateId,
      payload: event.payload,
    });
    try {
      const res = await fetch(this.cfg.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          [SIGNATURE_HEADER]: sign(body, this.cfg.secret),
          [EVENT_ID_HEADER]: event.id,
        },
        body,
        signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 5000),
      });
      return res.ok
        ? { ok: true, httpStatus: res.status }
        : { ok: false, httpStatus: res.status, error: `HTTP ${res.status}` };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
}
