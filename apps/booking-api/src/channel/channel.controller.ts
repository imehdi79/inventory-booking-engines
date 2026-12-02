import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Query,
  ServiceUnavailableException,
  type RawBodyRequest,
  Req,
} from '@nestjs/common';
import {
  OutboxEnvelope,
  bookingEndpoints,
  type ChannelEvent,
  type ChannelEventQuery,
  type ChannelInboxResult,
} from '@repo/contracts';
import {
  AppError,
  APP_CONFIG,
  Public,
  RW_DB,
  SkipIdempotency,
  ZodValidationPipe,
  type Db,
} from '@repo/server-kit';
import { Can, NoRequestTx, Serialize, currentTx } from '@repo/tenancy';
import { and, desc, eq, inArray, lt } from 'drizzle-orm';
import type { Request } from 'express';
import { channelInbox, outboxDeliveries, outboxEvents } from '../db/schema.js';
import type { BookingConfig } from '../config.js';
import { decodeCursor, encodeCursor } from '../common/cursor.js';
import { SIGNATURE_HEADER, verifySignature } from './signature.js';

export const RANDOM: unique symbol = Symbol('RANDOM');

@Controller()
export class ChannelController {
  constructor(
    @Inject(RW_DB) private readonly db: Db,
    @Inject(APP_CONFIG) private readonly cfg: BookingConfig,
    @Inject(RANDOM) private readonly random: () => number,
  ) {}

  /** Mock channel manager: HMAC check, simulated failure (demo only), dedupe by event id (BKG-07). */
  @Post('mock-channel/inbox')
  @Public()
  @HttpCode(200)
  @SkipIdempotency()
  @NoRequestTx()
  @Serialize(null)
  async inbox(
    @Req() req: RawBodyRequest<Request>,
    @Body() body: unknown,
  ): Promise<ChannelInboxResult> {
    const raw = req.rawBody ?? Buffer.from(JSON.stringify(body));
    if (!verifySignature(raw, req.header(SIGNATURE_HEADER), this.cfg.CHANNEL_WEBHOOK_SECRET))
      throw new AppError('UNAUTHENTICATED', { detail: 'Bad signature' });
    if (this.cfg.DEMO_MODE && this.random() < this.cfg.MOCK_CHANNEL_FAILURE_RATE)
      throw new ServiceUnavailableException('Simulated channel failure');
    const parsed = OutboxEnvelope.safeParse(body);
    if (!parsed.success)
      throw new AppError('VALIDATION_FAILED', {
        errors: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    const inserted = await this.db
      .insert(channelInbox)
      .values({ eventId: parsed.data.id, type: parsed.data.type, payload: parsed.data })
      .onConflictDoNothing()
      .returning({ id: channelInbox.eventId });
    return { received: true, duplicate: inserted.length === 0 };
  }

  @Get('channel/events')
  @Can('channel.read')
  @Serialize(null)
  async events(
    @Query(new ZodValidationPipe(bookingEndpoints.listChannelEvents.query!)) q: ChannelEventQuery,
  ): Promise<{ items: ChannelEvent[]; nextCursor: string | null }> {
    const tx = currentTx();
    const seq = q.cursor ? decodeCursor<{ seq?: unknown }>(q.cursor).seq : null;
    if (seq !== null && (typeof seq !== 'string' || !/^d+$/.test(seq)))
      throw new AppError('VALIDATION_FAILED', {
        errors: [{ path: 'cursor', message: 'Invalid cursor' }],
      });
    const before = seq === null ? null : BigInt(seq);
    const rows = await tx
      .select()
      .from(outboxEvents)
      .where(
        and(
          q.status ? eq(outboxEvents.status, q.status) : undefined,
          before === null ? undefined : lt(outboxEvents.seq, before),
        ),
      )
      .orderBy(desc(outboxEvents.seq))
      .limit(q.limit + 1);
    const page = rows.slice(0, q.limit);
    const deliveries = page.length
      ? await tx
          .select()
          .from(outboxDeliveries)
          .where(
            inArray(
              outboxDeliveries.eventId,
              page.map((e) => e.id),
            ),
          )
          .orderBy(outboxDeliveries.seq)
      : [];
    const last = page[page.length - 1];
    return {
      items: page.map((e) => ({
        id: e.id,
        type: e.type,
        status: e.status as ChannelEvent['status'],
        attempts: e.attempts,
        createdAt: e.createdAt.toISOString(),
        deliveredAt: e.deliveredAt ? e.deliveredAt.toISOString() : null,
        lastError: e.lastError,
        deliveries: deliveries
          .filter((d) => d.eventId === e.id)
          .map((d) => ({
            id: d.id,
            attempt: d.attempt,
            attemptedAt: d.attemptedAt.toISOString(),
            httpStatus: d.httpStatus,
            error: d.error,
            durationMs: d.durationMs,
          })),
      })),
      nextCursor: rows.length > q.limit && last ? encodeCursor({ seq: last.seq.toString() }) : null,
    };
  }
}
