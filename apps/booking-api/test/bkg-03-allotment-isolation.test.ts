import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createTestDb, type TestDb } from './support/db.js';
import { inventoryCounterMismatches } from './support/integrity.js';
import { buildWorld, Harness, type World } from './support/world.js';

describe('BKG-03 an agency never consumes another agency allotment', () => {
  let db: TestDb;
  let h: Harness;
  let w: World;

  beforeAll(async () => {
    db = await createTestDb();
    w = await buildWorld(db, { total: 5, allot: 3 }); // X owns 3 of 5 rooms
    h = new Harness(db);
  });
  afterAll(async () => {
    await h.close();
    await db.drop();
  });

  it('agency Y can only take free rooms, never X rooms', async () => {
    await h.hold(w.y, w, { from: 1 });
    await h.hold(w.y, w, { from: 1 });
    await expect(h.hold(w.y, w, { from: 1 })).rejects.toMatchObject({ code: 'NO_AVAILABILITY' });
    const [row] = (
      await h.ownerDb.execute<{ held: number; sold: number }>(
        sql`SELECT held, sold FROM allotment_nights WHERE contract_id = ${w.ids.contractX}::uuid AND night = ${'2030-03-02'}::date`,
      )
    ).rows;
    expect(row).toEqual({ held: 0, sold: 0 });
    // X still gets its three.
    for (let i = 0; i < 3; i++) await h.hold(w.x, w, { from: 1 });
    expect(await inventoryCounterMismatches(h.ownerDb)).toEqual([]);
  });

  it('RLS hides X rows from Y and from outsiders; an UPDATE by Y touches nothing', async () => {
    const seen = await h.run(w.y, (tx) => tx.execute(sql`SELECT * FROM allotment_nights`));
    expect(seen.rows).toHaveLength(0);
    const touched = await h.run(w.y, (tx) =>
      tx.execute(sql`UPDATE allotment_nights SET held = 1 RETURNING *`),
    );
    expect(touched.rows).toHaveLength(0);
    const z = await h.run(w.z, (tx) => tx.execute(sql`SELECT * FROM allotment_nights`));
    expect(z.rows).toHaveLength(0);
    const x = await h.run(w.x, (tx) => tx.execute(sql`SELECT * FROM allotment_nights`));
    expect(x.rows.length).toBeGreaterThan(0);
  });
});
