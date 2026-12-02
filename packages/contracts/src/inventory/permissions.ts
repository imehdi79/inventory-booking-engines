import { z } from 'zod';

export const InventoryRole = z
  .enum(['admin', 'warehouse_manager', 'clerk', 'sales', 'auditor'])
  .meta({ id: 'InventoryRole' });
export type InventoryRole = z.infer<typeof InventoryRole>;
export const INVENTORY_ROLES = InventoryRole.options;

export const InventoryPermission = z
  .enum([
    'item.read',
    'stock.read',
    'stock.receive',
    'stock.issue',
    'stock.reserve',
    'transfer.ship',
    'transfer.receive',
    'transfer.cancel',
    'stock.adjust.request',
    'stock.adjust.approve',
    'valuation.read',
    'integrity.read',
    'demo.race',
  ])
  .meta({ id: 'InventoryPermission' });
export type InventoryPermission = z.infer<typeof InventoryPermission>;
export const INVENTORY_PERMISSIONS = InventoryPermission.options;

/** Scope types a role assignment can carry in the inventory app. */
export const INVENTORY_SCOPE_TYPES = ['warehouse'] as const;

const READ: readonly InventoryPermission[] = ['item.read', 'stock.read', 'demo.race'];
const STOCK_OPS: readonly InventoryPermission[] = [
  'stock.receive',
  'stock.issue',
  'transfer.ship',
  'transfer.receive',
  'stock.adjust.request',
];

/** Role -> permissions (CONTRACT 4.5). Scope is enforced separately by the PermissionGuard. */
export const INVENTORY_ROLE_PERMISSIONS: Readonly<
  Record<InventoryRole, readonly InventoryPermission[]>
> = {
  admin: INVENTORY_PERMISSIONS,
  warehouse_manager: [
    ...READ,
    ...STOCK_OPS,
    'stock.reserve',
    'transfer.cancel',
    'stock.adjust.approve',
  ],
  clerk: [...READ, ...STOCK_OPS],
  sales: [...READ, 'stock.reserve'],
  auditor: [...READ, 'valuation.read', 'integrity.read'],
};
