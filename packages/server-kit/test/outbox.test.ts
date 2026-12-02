import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { OutboxRelay, enqueueOutbox, type DeliveryResult, type OutboxRow } from '../src/index.js';
import { ORG_A, ORG_B, startDb, type TestDb } from './support.js';

let db: TestDb;
beforeAll(async () => {
  db = await startDb();
});
afterAll(async () => {
  await db.stop();
});
beforeEach(async () => {
  await db.owner.query('TRUNCATE outbox_deliveries, outbox_events CASCADE');
});

class TestRelay extends OutboxRelay {
  readonly seen: string[] = [];
  constructor(
    testDb: TestDb,
    opts: { batchSize: number; maxAttempts: number; leaseMs?: number },
    private readonly behave: (e: OutboxRow) => Promise<DeliveryResult> = () =>
      Promise.resolve({ ok: true, httpStatus: 200 }),
  ) {
    super(testDb.jobsDb, opts);
  }
  protected async deliver(e: OutboxRow): Promise<DeliveryResult> {
    this.seen.push(e.id);
    return this.behave(e);
  }
}

const enqueue = async (orgId: string, n: number) => {
  for (let i = 0; i < n; i++) {
    await db.owner.query(
      `INSERT INTO outbox_events (org_id, type, aggregate_type, aggregate_id, payload) VALUES ($1,'t','x',gen_random_uuid(),'{"i":1}')`,
      [orgId],
    );
  }
};
const events = async () =>
  (await db.owner.query('SELECT id, status, attempts, last_error FROM outbox_events ORDER BY seq'))
    .rows;

describe('enqueueOutbox', () => {
  it('inserts under the caller tenant without RETURNING, and WITH CHECK blocks other orgs', async () => {
    const { id } = await db.rwDb.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.org_id', ${ORG_A}, true)`);
      return enqueueOutbox(tx, {
        orgId: ORG_A,
        type: 'booking.held',
        aggregateType: 'booking',
        aggregateId: ORG_B,
        payload: { a: 1 },
      });
    });
    const rows = (await db.owner.query('SELECT * FROM outbox_events WHERE id=$1', [id])).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: 'pending',
      attempts: 0,
      org_id: ORG_A,
      payload: { a: 1 },
    });
    await expect(
      db.rwDb.transaction(async (tx) => {
        await tx.execute(sql`SELECT set_config('app.org_id', ${ORG_A}, true)`);
        await enqueueOutbox(tx, {
          orgId: ORG_B,
          type: 't',
          aggregateType: 'x',
          aggregateId: ORG_B,
          payload: {},
        });
      }),
    ).rejects.toThrow();
  });

  it('app_rw cannot update events', async () => {
    await enqueue(ORG_A, 1);
    const c = await db.rw.connect();
    try {
      await c.query('BEGIN');
      await c.query(`SELECT set_config('app.org_id', '${ORG_A}', true)`);
      await expect(c.query(`UPDATE outbox_events SET status='dead'`)).rejects.toThrow(
        /permission denied/,
      );
    } finally {
      await c.query('ROLLBACK');
      c.release();
    }
  });
});

describe('OutboxRelay', () => {
  it('delivers, records a delivery row with the event org, marks delivered', async () => {
    await enqueue(ORG_B, 3);
    const relay = new TestRelay(db, { batchSize: 10, maxAttempts: 3 });
    expect(await relay.runOnce()).toEqual({ claimed: 3, delivered: 3, failed: 0, dead: 0 });
    expect((await events()).every((e) => e.status === 'delivered')).toBe(true);
    const d = (await db.owner.query('SELECT org_id, attempt, http_status FROM outbox_deliveries'))
      .rows;
    expect(d).toHaveLength(3);
    expect(d.every((r) => r.org_id === ORG_B && r.attempt === 1 && r.http_status === 200)).toBe(
      true,
    );
    expect(await relay.runOnce()).toEqual({ claimed: 0, delivered: 0, failed: 0, dead: 0 });
  });

  it('respects batchSize and orders by seq', async () => {
    await enqueue(ORG_A, 5);
    const relay = new TestRelay(db, { batchSize: 2, maxAttempts: 3 });
    expect((await relay.runOnce()).claimed).toBe(2);
    const order = (await events()).map((e) => e.id);
    expect(relay.seen).toEqual(order.slice(0, 2));
  });

  it('a failure backs off, retries later, and goes dead after maxAttempts', async () => {
    await enqueue(ORG_A, 1);
    const relay = new TestRelay(db, { batchSize: 5, maxAttempts: 2 }, () =>
      Promise.resolve({ ok: false, httpStatus: 503, error: 'down' }),
    );
    expect(await relay.runOnce()).toEqual({ claimed: 1, delivered: 0, failed: 1, dead: 0 });
    let [e] = await events();
    expect(e).toMatchObject({ status: 'pending', attempts: 1, last_error: 'down' });
    // Back-off is jittered (maybe 0 ms), so push it due explicitly.
    await db.owner.query(`UPDATE outbox_events SET next_attempt_at = now() - interval '1 second'`);
    expect(await relay.runOnce()).toEqual({ claimed: 1, delivered: 0, failed: 0, dead: 1 });
    [e] = await events();
    expect(e).toMatchObject({ status: 'dead', attempts: 2 });
    expect((await relay.runOnce()).claimed).toBe(0);
    const d = (
      await db.owner.query('SELECT attempt, error FROM outbox_deliveries ORDER BY attempt')
    ).rows;
    expect(d).toEqual([
      { attempt: 1, error: 'down' },
      { attempt: 2, error: 'down' },
    ]);
  });

  it('a failed event is pushed into the future by the backoff', async () => {
    await enqueue(ORG_A, 1);
    const relay = new TestRelay(db, { batchSize: 5, maxAttempts: 9 }, () =>
      Promise.resolve({ ok: false, error: 'x' }),
    );
    await relay.runOnce();
    const r = await db.owner.query(
      `SELECT next_attempt_at <= now() + interval '2 seconds' AS soon FROM outbox_events`,
    );
    expect(r.rows[0].soon).toBe(true); // attempt 1: full jitter below 1 s, never the 30 s lease
  });

  it('a throwing deliver() counts as a failed attempt', async () => {
    await enqueue(ORG_A, 1);
    const relay = new TestRelay(db, { batchSize: 5, maxAttempts: 5 }, () =>
      Promise.reject(new Error('socket hang up')),
    );
    expect((await relay.runOnce()).failed).toBe(1);
    expect((await events())[0]).toMatchObject({ last_error: 'socket hang up' });
  });

  it('leases claimed rows: no tx is open during delivery and a second relay skips them', async () => {
    await enqueue(ORG_A, 2);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => (release = r));
    const slow = new TestRelay(db, { batchSize: 5, maxAttempts: 3 }, async () => {
      await gate;
      return { ok: true };
    });
    const running = slow.runOnce();
    await new Promise((r) => setTimeout(r, 500));
    const open = await db.owner.query(
      `SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname='app' AND state='idle in transaction'`,
    );
    expect(open.rows[0].n).toBe(0);
    const other = new TestRelay(db, { batchSize: 5, maxAttempts: 3 });
    expect((await other.runOnce()).claimed).toBe(0);
    release();
    expect((await running).delivered).toBe(2);
  });

  it('an expired lease lets another relay re-claim (crash recovery)', async () => {
    await enqueue(ORG_A, 1);
    await db.owner.query(`UPDATE outbox_events SET next_attempt_at = now() - interval '1 second'`);
    const relay = new TestRelay(db, { batchSize: 5, maxAttempts: 3 });
    expect((await relay.runOnce()).delivered).toBe(1);
  });

  it('two relays in parallel never claim the same event (SKIP LOCKED)', async () => {
    await enqueue(ORG_A, 40);
    const a = new TestRelay(db, { batchSize: 10, maxAttempts: 3 });
    const b = new TestRelay(db, { batchSize: 10, maxAttempts: 3 });
    const rounds = await Promise.all([a.runOnce(), b.runOnce(), a.runOnce(), b.runOnce()]);
    const all = [...a.seen, ...b.seen];
    expect(new Set(all).size).toBe(all.length);
    expect(all).toHaveLength(40);
    expect(rounds.reduce((n, r) => n + r.delivered, 0)).toBe(40);
    expect((await events()).every((e) => e.status === 'delivered' && e.attempts === 1)).toBe(true);
  });
});
