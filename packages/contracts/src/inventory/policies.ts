import type { FieldPolicyRegistry, WritePolicyRegistry } from '../common/policy.js';

const COST_ROLES = ['admin', 'warehouse_manager', 'auditor'] as const;
const costOnly = (...fields: string[]) => ({
  restricted: Object.fromEntries(fields.map((f) => [f, COST_ROLES])),
});

/** Restricted fields per resource (CONTRACT 4.6). Clerk and sales never receive a cost key. */
export const INVENTORY_FIELD_POLICIES: FieldPolicyRegistry = {
  Item: costOnly('avgCost'),
  ItemDetail: { restricted: {}, nested: { item: 'Item', lots: 'LotBalance' } },
  StockRow: costOnly('avgCost', 'value'),
  LotBalance: costOnly('value'),
  Movement: costOnly('unitCost', 'value'),
  LedgerEntry: costOnly('unitCost', 'value'),
  Transfer: costOnly('value'),
  Adjustment: costOnly('value'),
  IssueResult: { restricted: {}, nested: { movements: 'Movement' } },
  ReceiptResult: { restricted: {}, nested: { movement: 'Movement' } },
  TransferDetail: { restricted: {}, nested: { transfer: 'Transfer' } },
};

/** Request field -> roles that may write it. */
export const INVENTORY_WRITE_POLICIES: WritePolicyRegistry = {
  ReceiptRequest: { unitCostMinor: ['admin', 'warehouse_manager'] },
};
