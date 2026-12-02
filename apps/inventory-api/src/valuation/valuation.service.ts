import { Injectable } from '@nestjs/common';
import { roundHalfAwayFromZero, type Valuation } from '@repo/contracts';
import type { Tx } from '@repo/server-kit';
import { sql } from 'drizzle-orm';
import { StockLedger } from '../stock/stock-ledger.js';

/** Moving-average valuation (ADR-009): sum of on_hand x avg_cost per warehouse, plus stock in transit. */
@Injectable()
export class ValuationService {
  constructor(private readonly ledger: StockLedger) {}

  async valuation(tx: Tx): Promise<Valuation> {
    const { currency } = await this.ledger.settings(tx);
    // Sums stay NUMERIC (strings) until the single rounding step per figure.
    const perWarehouse = await tx.execute<{ id: string; code: string; value: string }>(sql`
      select w.id, w.code, coalesce(sum(sb.on_hand * i.avg_cost), 0)::text as value
      from warehouses w
      left join stock_balances sb on sb.warehouse_id = w.id
      left join items i on i.id = sb.item_id
      group by w.id, w.code
      order by w.code`);
    const transit = await tx.execute<{ value: string }>(sql`
      select coalesce(sum(t.qty * i.avg_cost), 0)::text as value
      from transfers t join items i on i.id = t.item_id
      where t.status = 'shipped'`);

    const warehouses = perWarehouse.rows.map((r) => ({
      warehouseId: r.id,
      code: r.code,
      value: { amountMinor: roundHalfAwayFromZero(r.value), currency },
    }));
    const inTransit = {
      amountMinor: roundHalfAwayFromZero(transit.rows[0]?.value ?? '0'),
      currency,
    };
    const total = {
      amountMinor: warehouses.reduce((s, w) => s + w.value.amountMinor, inTransit.amountMinor),
      currency,
    };
    return { currency, warehouses, inTransit, total, asOf: new Date().toISOString() };
  }
}
