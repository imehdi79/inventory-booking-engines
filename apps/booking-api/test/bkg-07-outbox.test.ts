import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { ChannelRelay } from '../src/channel/channel-relay.js';
import { verifySignature } from '../src/channel/signature.js';
import { createTestDb, type TestDb } from './support/db.js';
import { buildWorld, Harness, type World } from './support/world.js';

const SECRET = 'a-test-webhook-secret';

describe('BKG-07 one outbox event per change; delivery is at least once without duplicate effects', () => {
  let db: TestDb;
  let h: Harness;
  let w: World;
  let server: Server;
  const applied = new Map<string, number>(); // event id -> effects applied (the receiver dedupes)
  const received: string[] = []; // every delivery attempt that passed the signature check
  let failNext = 0;

  beforeAll(async () => {
    db = await createTestDb();
    w = await buildWorld(db, { total: 10 });
    h = new Harness(db);
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const raw = Buffer.concat(chunks);
        if (!verifySignature(raw, req.headers['x-signature'] as string | undefined, SECRET)) {
          res.writeHead(401).end();
          return;
        }
        if (failNext > 0) {
          failNext--;
          res.writeHead(503).end();
          return;
        }
        const id = (JSON.parse(raw.toString()) as { id: string }).id;
        received.push(id);
        if (!applied.has(id)) applied.set(id, 1);
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"received":true}');
      });
    }).listen(0);
    await new Promise((r) => server.once('listening', r));
  });
  afterAll(async () => {
    server.close();
    await h.close();
    await db.drop();
  });

  const relay = (maxAttempts = 8) =>
    new ChannelRelay(drizzle(h.jobs), {
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mock-channel/inbox`,
      secret: SECRET,
      batchSize: 20,
      maxAttempts,
    });

  it('every committed change writes exactly one event, owned by the hotel group; rollbacks write none', async () => {
    const b = await h.hold(w.x, w, { from: 1 });
    await h.run(w.x, (tx) => h.svc.confirm(tx, w.x, b.id, 'tok_ok'));
    await h.run(w.x, (tx) => h.svc.cancel(tx, w.x, b.id));
    await expect(h.run(w.x, (tx) => h.svc.confirm(tx, w.x, b.id, 'tok_ok'))).rejects.toThrow(); // illegal: no event
    const rows = await h.ownerDb.execute<{ type: string; org_id: string }>(
      sql`SELECT type, org_id FROM outbox_events WHERE aggregate_id = ${b.id}::uuid ORDER BY seq`,
    );
    expect(rows.rows.map((r) => r.type)).toEqual([
      'booking.held',
      'booking.confirmed',
      'booking.cancelled',
    ]);
    expect(rows.rows.every((r) => r.org_id === w.ids.hotelA)).toBe(true);
  });

  it('an agency session can insert a hotel event for its contract but never read it, and not for others', async () => {
    const seen = await h.run(w.x, (tx) => tx.execute(sql`SELECT * FROM outbox_events`));
    expect(seen.rows).toHaveLength(0);
    await expect(
      h.run(w.z, (tx) =>
        tx.execute(sql`INSERT INTO outbox_events (id, org_id, type, aggregate_type, aggregate_id, payload)
          VALUES (gen_random_uuid(), ${w.ids.hotelA}::uuid, 'booking.held', 'booking', gen_random_uuid(), '{}')`),
      ),
    ).rejects.toThrow();
  });

  it('the relay retries failures with backoff and delivers every event; the receiver applies each once', async () => {
    failNext = 4;
    const r = relay();
    let guard = 0;
    for (;;) {
      await r.runOnce();
      const pending = await h.ownerDb.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM outbox_events WHERE status = 'pending'`,
      );
      if ((pending.rows[0]?.n ?? 0) === 0 || ++guard > 30) break;
      // make failed events due again (backoff is jittered up to seconds) instead of sleeping
      await h.ownerDb.execute(
        sql`UPDATE outbox_events SET next_attempt_at = now() WHERE status = 'pending'`,
      );
    }
    const all = await h.ownerDb.execute<{ status: string; attempts: number }>(
      sql`SELECT status, attempts FROM outbox_events`,
    );
    expect(all.rows.every((e) => e.status === 'delivered')).toBe(true);
    expect(all.rows.some((e) => e.attempts > 0)).toBe(true); // retries really happened
    const deliveries = await h.ownerDb.execute<{ org_id: string }>(
      sql`SELECT org_id FROM outbox_deliveries`,
    );
    expect(deliveries.rows.length).toBeGreaterThan(all.rows.length); // failed attempts are logged too
    expect(deliveries.rows.every((d) => d.org_id === w.ids.hotelA)).toBe(true);
    expect([...applied.values()].every((n) => n === 1)).toBe(true);
    expect(applied.size).toBe(all.rows.length);
  });

  it('an event that keeps failing goes dead after the maximum attempts', async () => {
    await h.hold(w.y, w, { from: 9 });
    failNext = 1000;
    const r = relay(2);
    for (let i = 0; i < 3; i++) {
      await r.runOnce();
      await h.ownerDb.execute(
        sql`UPDATE outbox_events SET next_attempt_at = now() WHERE status = 'pending'`,
      );
    }
    const dead = await h.ownerDb.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM outbox_events WHERE status = 'dead'`,
    );
    expect(dead.rows[0]?.n).toBe(1);
    failNext = 0;
  });
});
