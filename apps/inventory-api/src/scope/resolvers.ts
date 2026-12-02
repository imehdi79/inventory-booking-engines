import { Uuid } from '@repo/contracts';
import type { ScopeResolver } from '@repo/tenancy';
import { eq } from 'drizzle-orm';
import { adjustments, reservations, transfers } from '../db/schema.js';

const validId = (id: string | undefined): id is string => Uuid.safeParse(id).success;

/** App-registered scope resolvers named in CONTRACT 4.7 (`resolver:<name>`). Unknown or malformed ids give null. */
export const inventoryScopeResolvers: Readonly<Record<string, ScopeResolver>> = {
  reservationWarehouse: async ({ tx, params }) => {
    if (!validId(params.id)) return null;
    const [r] = await tx
      .select({ w: reservations.warehouseId })
      .from(reservations)
      .where(eq(reservations.id, params.id));
    return r?.w ?? null;
  },
  transferSource: async ({ tx, params }) => {
    if (!validId(params.id)) return null;
    const [r] = await tx
      .select({ w: transfers.fromWarehouseId })
      .from(transfers)
      .where(eq(transfers.id, params.id));
    return r?.w ?? null;
  },
  transferDestination: async ({ tx, params }) => {
    if (!validId(params.id)) return null;
    const [r] = await tx
      .select({ w: transfers.toWarehouseId })
      .from(transfers)
      .where(eq(transfers.id, params.id));
    return r?.w ?? null;
  },
  adjustmentWarehouse: async ({ tx, params }) => {
    if (!validId(params.id)) return null;
    const [r] = await tx
      .select({ w: adjustments.warehouseId })
      .from(adjustments)
      .where(eq(adjustments.id, params.id));
    return r?.w ?? null;
  },
};
