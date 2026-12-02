import { describe, expect, it, vi } from 'vitest';
import {
  BOOKING_FIELD_POLICIES,
  BOOKING_ROLE_PERMISSIONS,
  INVENTORY_FIELD_POLICIES,
  INVENTORY_ROLE_PERMISSIONS,
  INVENTORY_WRITE_POLICIES,
} from '@repo/contracts';
import {
  applyFieldPolicy,
  can,
  currentTx,
  effectivePermissions,
  getRequestContext,
  runInTenantTx,
  runWithContext,
  tryGetRequestContext,
  unwritableFields,
  type RequestContext,
} from './index.js';
import type { Db, Tx } from './types.js';

const WH_A = '11111111-1111-4111-8111-111111111111';
const WH_B = '22222222-2222-4222-8222-222222222222';
const clerkA = [{ role: 'clerk', scope: { type: 'warehouse', id: WH_A } }];

describe('can', () => {
  it('scoped grant works only inside its scope (TEN-03, pure part)', () => {
    const w = { type: 'warehouse', id: WH_A };
    expect(can(clerkA, INVENTORY_ROLE_PERMISSIONS, 'stock.issue', w)).toBe(true);
    expect(
      can(clerkA, INVENTORY_ROLE_PERMISSIONS, 'stock.issue', { type: 'warehouse', id: WH_B }),
    ).toBe(false);
    expect(
      can(clerkA, INVENTORY_ROLE_PERMISSIONS, 'stock.issue', { type: 'property', id: WH_A }),
    ).toBe(false);
  });
  it('no endpoint scope: any grant with the permission', () => {
    expect(can(clerkA, INVENTORY_ROLE_PERMISSIONS, 'stock.read')).toBe(true);
    expect(can(clerkA, INVENTORY_ROLE_PERMISSIONS, 'valuation.read')).toBe(false);
  });
  it('unscoped grant works in any scope; unknown roles grant nothing', () => {
    const admin = [{ role: 'admin', scope: null }];
    expect(
      can(admin, INVENTORY_ROLE_PERMISSIONS, 'stock.issue', { type: 'warehouse', id: WH_B }),
    ).toBe(true);
    expect(can([{ role: 'ghost', scope: null }], INVENTORY_ROLE_PERMISSIONS, 'item.read')).toBe(
      false,
    );
    expect(can([], INVENTORY_ROLE_PERMISSIONS, 'item.read')).toBe(false);
  });
  it('a second grant can cover what the first cannot', () => {
    const grants = [...clerkA, { role: 'sales', scope: null }];
    expect(
      can(grants, INVENTORY_ROLE_PERMISSIONS, 'stock.reserve', { type: 'warehouse', id: WH_B }),
    ).toBe(true);
  });
});

describe('effectivePermissions', () => {
  it('is the sorted union over grants', () => {
    const p = effectivePermissions(
      [
        { role: 'clerk', scope: { type: 'warehouse', id: WH_A } },
        { role: 'sales', scope: null },
      ],
      INVENTORY_ROLE_PERMISSIONS,
    );
    expect(p).toEqual([...new Set(p)].sort());
    expect(p).toContain('stock.reserve');
    expect(p).toContain('stock.issue');
    expect(p).not.toContain('valuation.read');
  });
});

describe('applyFieldPolicy (TEN-04, pure part)', () => {
  const stockRow = {
    itemId: 'i',
    onHand: 5,
    avgCost: '12.000000',
    value: { amountMinor: 60, currency: 'EUR' },
  };

  it('deletes cost keys for clerk and sales, keeps them for auditor', () => {
    for (const role of ['clerk', 'sales']) {
      const out = applyFieldPolicy(
        stockRow,
        'StockRow',
        [role],
        INVENTORY_FIELD_POLICIES,
      ) as object;
      expect(Object.keys(out)).toEqual(['itemId', 'onHand']);
    }
    const aud = applyFieldPolicy(
      stockRow,
      'StockRow',
      ['auditor'],
      INVENTORY_FIELD_POLICIES,
    ) as object;
    expect(Object.keys(aud)).toEqual(Object.keys(stockRow));
  });
  it('does not mutate its input', () => {
    applyFieldPolicy(stockRow, 'StockRow', ['clerk'], INVENTORY_FIELD_POLICIES);
    expect('avgCost' in stockRow).toBe(true);
  });
  it('walks arrays, pages and nested resources', () => {
    const issue = {
      picks: [{ qty: 1 }],
      movements: [{ id: 'm', unitCost: '1.0', value: {}, qty: -1 }],
    };
    expect(applyFieldPolicy(issue, 'IssueResult', ['clerk'], INVENTORY_FIELD_POLICIES)).toEqual({
      picks: [{ qty: 1 }],
      movements: [{ id: 'm', qty: -1 }],
    });
    const page = { items: [{ id: 'm', unitCost: '1.0', runningBalance: 3 }], nextCursor: null };
    expect(applyFieldPolicy(page, 'LedgerEntry', ['sales'], INVENTORY_FIELD_POLICIES)).toEqual({
      items: [{ id: 'm', runningBalance: 3 }],
      nextCursor: null,
    });
  });
  it('unions over all roles of the caller', () => {
    const out = applyFieldPolicy(
      { id: 'i', avgCost: '1.0' },
      'Item',
      ['clerk', 'auditor'],
      INVENTORY_FIELD_POLICIES,
    );
    expect(out).toEqual({ id: 'i', avgCost: '1.0' });
  });
  it('booking: front_desk gets no money, agent gets sell only', () => {
    const booking = {
      id: 'b',
      priceTotal: {},
      netTotal: {},
      sellTotal: {},
      marginTotal: {},
      penaltyNet: null,
      penaltySell: null,
      guestName: 'G',
    };
    const keys = (role: string) =>
      Object.keys(applyFieldPolicy(booking, 'Booking', [role], BOOKING_FIELD_POLICIES) as object);
    expect(keys('front_desk')).toEqual(['id', 'guestName']);
    expect(keys('agency_agent')).toEqual(['id', 'sellTotal', 'penaltySell', 'guestName']);
    expect(keys('hotel_admin')).toEqual([
      'id',
      'priceTotal',
      'netTotal',
      'penaltyNet',
      'guestName',
    ]);
    expect(keys('agency_manager')).toEqual(Object.keys(booking));
    expect(BOOKING_ROLE_PERMISSIONS.front_desk).not.toContain('booking.create');
  });
  it('fails closed on an unknown resource', () => {
    expect(() => applyFieldPolicy({}, 'Nope', ['admin'], INVENTORY_FIELD_POLICIES)).toThrow(/Nope/);
  });
});

describe('unwritableFields', () => {
  const check = (body: unknown, roles: string[], schema = 'ReceiptRequest') =>
    unwritableFields(body, schema, roles, INVENTORY_WRITE_POLICIES);

  it('flags a clerk sending unitCostMinor, not a manager and not an absent key', () => {
    const body = { itemId: 'i', unitCostMinor: 100 };
    expect(check(body, ['clerk'])).toEqual(['unitCostMinor']);
    expect(check(body, ['clerk', 'warehouse_manager'])).toEqual([]);
    expect(check({ itemId: 'i' }, ['clerk'])).toEqual([]);
    expect(check({ unitCostMinor: undefined }, ['clerk'])).toEqual([]);
    expect(check('nope', ['clerk'])).toEqual([]);
    expect(check(body, ['clerk'], 'UnknownRequest')).toEqual([]);
  });
});

describe('request context', () => {
  const ctx: RequestContext = {
    requestId: 'r',
    userId: 'u',
    orgId: 'o',
    orgKind: 'company',
    name: 'N',
    roles: [],
  };
  it('is bound inside runWithContext only', async () => {
    expect(tryGetRequestContext()).toBeUndefined();
    expect(() => getRequestContext()).toThrow();
    await runWithContext(ctx, async () => {
      await Promise.resolve();
      expect(getRequestContext()).toBe(ctx);
    });
    expect(tryGetRequestContext()).toBeUndefined();
  });
  it('currentTx throws outside a tx', () => {
    expect(() => currentTx()).toThrow();
  });
});

describe('runInTenantTx', () => {
  it('sets both settings first, binds currentTx, and returns the result', async () => {
    const calls: string[] = [];
    const execute = vi.fn((q: unknown) => {
      calls.push('set_config');
      return Promise.resolve(q);
    });
    const tx = { execute } as unknown as Tx;
    const db = {
      transaction: (fn: (t: Tx) => Promise<unknown>) => {
        calls.push('begin');
        return fn(tx);
      },
    } as unknown as Db;

    const out = await runInTenantTx(db, { orgId: 'org-1', userId: 'user-1' }, (t) => {
      calls.push('fn');
      expect(t).toBe(tx);
      expect(currentTx()).toBe(tx);
      return Promise.resolve(42);
    });
    expect(out).toBe(42);
    expect(calls).toEqual(['begin', 'set_config', 'fn']);
    const sqlText = JSON.stringify(execute.mock.calls[0]);
    expect(sqlText).toContain('app.org_id');
    expect(sqlText).toContain('app.user_id');
    expect(sqlText).toContain('org-1');
    expect(() => currentTx()).toThrow();
  });
});
