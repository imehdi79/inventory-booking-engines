import { Injectable } from '@nestjs/common';
import type { IntegrityMismatch, IntegrityReport } from '@repo/contracts';
import type { Tx } from '@repo/server-kit';
import { sql } from 'drizzle-orm';

interface MismatchRow extends Record<string, unknown> {
  kind: IntegrityMismatch['kind'];
  item_id: string;
  warehouse_id: string | null;
  lot_id: string | null;
  expected: number;
  actual: number;
}

/**
 * Rebuilds every projection from the ledger and compares (ADR-003, INV-02). One statement, so it reads a
 * single snapshot even under READ COMMITTED: concurrent movements can't produce a false mismatch.
 */
@Injectable()
export class IntegrityService {
  async check(tx: Tx): Promise<IntegrityReport> {
    const result = await tx.execute<MismatchRow>(sql`
      with
      per_wh as (
        select item_id, warehouse_id, sum(qty)::int as q from stock_movements group by 1, 2
      ),
      per_lot as (
        select item_id, warehouse_id, lot_id, sum(qty)::int as q
        from stock_movements where lot_id is not null group by 1, 2, 3
      ),
      per_res as (
        select item_id, warehouse_id, sum(qty)::int as q
        from reservations where status = 'active' group by 1, 2
      ),
      bal as (
        select coalesce(a.item_id, b.item_id) as item_id, coalesce(a.warehouse_id, b.warehouse_id) as warehouse_id,
               coalesce(a.q, 0) as expected, coalesce(b.on_hand, 0) as actual
        from per_wh a full join stock_balances b
          on b.item_id = a.item_id and b.warehouse_id = a.warehouse_id
      ),
      lotbal as (
        select coalesce(a.item_id, b.item_id) as item_id, coalesce(a.warehouse_id, b.warehouse_id) as warehouse_id,
               coalesce(a.lot_id, b.lot_id) as lot_id, coalesce(a.q, 0) as expected, coalesce(b.on_hand, 0) as actual
        from per_lot a full join stock_lot_balances b
          on b.item_id = a.item_id and b.warehouse_id = a.warehouse_id and b.lot_id = a.lot_id
      ),
      res as (
        select coalesce(a.item_id, b.item_id) as item_id, coalesce(a.warehouse_id, b.warehouse_id) as warehouse_id,
               coalesce(a.q, 0) as expected, coalesce(b.reserved, 0) as actual
        from per_res a full join stock_balances b
          on b.item_id = a.item_id and b.warehouse_id = a.warehouse_id
      ),
      books as (
        select i.id as item_id,
               (coalesce((select sum(m.qty) from stock_movements m where m.item_id = i.id), 0)
                + coalesce((select sum(t.qty) from transfers t where t.item_id = i.id and t.status = 'shipped'), 0))::int as expected,
               i.qty_on_books as actual
        from items i
      )
      select 'balance' as kind, item_id, warehouse_id, null::uuid as lot_id, expected, actual from bal where expected <> actual
      union all
      select 'lot_balance', item_id, warehouse_id, lot_id, expected, actual from lotbal where expected <> actual
      union all
      select 'reserved', item_id, warehouse_id, null::uuid, expected, actual from res where expected <> actual
      union all
      select 'qty_on_books', item_id, null::uuid, null::uuid, expected, actual from books where expected <> actual`);

    const mismatches: IntegrityMismatch[] = result.rows.map((r) => ({
      kind: r.kind,
      itemId: r.item_id,
      warehouseId: r.warehouse_id,
      lotId: r.lot_id,
      expected: r.expected,
      actual: r.actual,
    }));
    return { ok: mismatches.length === 0, checkedAt: new Date().toISOString(), mismatches };
  }
}
