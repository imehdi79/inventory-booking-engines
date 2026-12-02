import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createTestDb, type TestDb } from './support/db.js';
import { buildWorld, Harness, type World } from './support/world.js';

describe('BKG-06 only legal transitions, each with an audit event', () => {
  let db: TestDb;
  let h: Harness;
  let w: World;

  beforeAll(async () => {
    db = await createTestDb();
    w = await buildWorld(db, { total: 10 });
    h = new Harness(db);
  });
  afterAll(async () => {
    await h.close();
    await db.drop();
  });

  const events = async (id: string) =>
    (
      await h.ownerDb.execute<{
        type: string;
        from_status: string | null;
        to_status: string;
        actor_user_id: string | null;
      }>(
        sql`SELECT type, from_status, to_status, actor_user_id FROM booking_events WHERE booking_id = ${id}::uuid ORDER BY seq`,
      )
    ).rows;

  it('held -> confirmed -> cancelled writes one event per change', async () => {
    const b = await h.hold(w.x, w, { from: 1 });
    await h.run(w.x, (tx) => h.svc.confirm(tx, w.x, b.id, 'tok_ok'));
    await h.run(w.x, (tx) => h.svc.cancel(tx, w.x, b.id));
    expect((await events(b.id)).map((e) => [e.type, e.from_status, e.to_status])).toEqual([
      ['held', null, 'held'],
      ['confirmed', 'held', 'confirmed'],
      ['cancelled', 'confirmed', 'cancelled'],
    ]);
    expect((await events(b.id)).every((e) => e.actor_user_id === w.x.userId)).toBe(true);
  });

  it('illegal moves are INVALID_TRANSITION and write nothing', async () => {
    const b = await h.hold(w.x, w, { from: 3 });
    await h.run(w.x, (tx) => h.svc.cancel(tx, w.x, b.id));
    await expect(h.run(w.x, (tx) => h.svc.cancel(tx, w.x, b.id))).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
    await expect(h.run(w.x, (tx) => h.svc.confirm(tx, w.x, b.id, 'tok_ok'))).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
    const c = await h.hold(w.x, w, { from: 5 });
    await h.run(w.x, (tx) => h.svc.confirm(tx, w.x, c.id, 'tok_ok'));
    await expect(h.run(w.x, (tx) => h.svc.confirm(tx, w.x, c.id, 'tok_ok'))).rejects.toMatchObject({
      code: 'INVALID_TRANSITION',
    });
    expect(await events(b.id)).toHaveLength(2);
    expect(await events(c.id)).toHaveLength(2);
  });

  it('the audit trail is append-only at the database level', async () => {
    const b = await h.hold(w.x, w, { from: 7 });
    await expect(
      h.run(w.x, (tx) =>
        tx.execute(sql`UPDATE booking_events SET type = 'x' WHERE booking_id = ${b.id}::uuid`),
      ),
    ).rejects.toThrow();
    await expect(
      h.run(w.x, (tx) =>
        tx.execute(sql`DELETE FROM booking_events WHERE booking_id = ${b.id}::uuid`),
      ),
    ).rejects.toThrow();
    // even the owner cannot rewrite history: the trigger fires for everyone
    await expect(
      h.ownerDb.execute(sql`DELETE FROM booking_events WHERE booking_id = ${b.id}::uuid`),
    ).rejects.toThrow();
  });
});
