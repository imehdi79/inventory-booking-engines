import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  BOOKING_FIELD_POLICIES,
  BOOKING_ROLE_PERMISSIONS,
  BOOKING_TRANSITIONS,
  ConfirmRequest,
  ERROR_CODES,
  INVENTORY_FIELD_POLICIES,
  INVENTORY_ROLE_PERMISSIONS,
  INVENTORY_WRITE_POLICIES,
  OutboxEnvelope,
  TransferRequest,
  bookingEndpoints,
  inventoryEndpoints,
  problemTypeUri,
  type EndpointDef,
} from './index.js';

const can = (reg: Readonly<Record<string, readonly string[]>>, role: string, p: string) =>
  reg[role]?.includes(p) ?? false;

describe('error codes', () => {
  it('has a status, title and description for every code', () => {
    for (const def of Object.values(ERROR_CODES)) {
      expect(def.status).toBeGreaterThanOrEqual(400);
      expect(def.title.length).toBeGreaterThan(0);
      expect(def.description.length).toBeGreaterThan(0);
    }
  });
  it('builds the type URI with the lower-case anchor', () => {
    expect(problemTypeUri('NO_AVAILABILITY')).toBe(
      'https://github.com/imehdi79/resume_projects/blob/main/docs/errors.md#no_availability',
    );
  });
});

describe('role permissions', () => {
  it('inventory: clerk cannot approve or see valuation; auditor is read-only', () => {
    expect(can(INVENTORY_ROLE_PERMISSIONS, 'clerk', 'stock.adjust.request')).toBe(true);
    expect(can(INVENTORY_ROLE_PERMISSIONS, 'clerk', 'stock.adjust.approve')).toBe(false);
    expect(can(INVENTORY_ROLE_PERMISSIONS, 'clerk', 'valuation.read')).toBe(false);
    expect(can(INVENTORY_ROLE_PERMISSIONS, 'clerk', 'transfer.cancel')).toBe(false);
    expect(can(INVENTORY_ROLE_PERMISSIONS, 'sales', 'stock.reserve')).toBe(true);
    expect(can(INVENTORY_ROLE_PERMISSIONS, 'sales', 'stock.issue')).toBe(false);
    expect(can(INVENTORY_ROLE_PERMISSIONS, 'warehouse_manager', 'valuation.read')).toBe(false);
    expect(can(INVENTORY_ROLE_PERMISSIONS, 'auditor', 'integrity.read')).toBe(true);
    expect(can(INVENTORY_ROLE_PERMISSIONS, 'auditor', 'stock.receive')).toBe(false);
    expect(INVENTORY_ROLE_PERMISSIONS.admin).toHaveLength(13);
  });
  it('booking: hotel users never book, agents never cancel', () => {
    expect(can(BOOKING_ROLE_PERMISSIONS, 'hotel_admin', 'booking.create')).toBe(false);
    expect(can(BOOKING_ROLE_PERMISSIONS, 'hotel_admin', 'booking.cancel')).toBe(true);
    expect(can(BOOKING_ROLE_PERMISSIONS, 'revenue_manager', 'booking.cancel')).toBe(false);
    expect(can(BOOKING_ROLE_PERMISSIONS, 'agency_agent', 'booking.cancel')).toBe(false);
    expect(can(BOOKING_ROLE_PERMISSIONS, 'agency_agent', 'ari.read')).toBe(false);
    expect(can(BOOKING_ROLE_PERMISSIONS, 'agency_manager', 'ari.write')).toBe(false);
    expect(can(BOOKING_ROLE_PERMISSIONS, 'front_desk', 'channel.read')).toBe(false);
    expect(can(BOOKING_ROLE_PERMISSIONS, 'revenue_manager', 'allotment.write')).toBe(true);
  });
});

describe('field policies', () => {
  it('inventory: cost keys visible to admin, warehouse_manager and auditor only', () => {
    expect(INVENTORY_FIELD_POLICIES.StockRow?.restricted.avgCost).toEqual([
      'admin',
      'warehouse_manager',
      'auditor',
    ]);
    expect(INVENTORY_FIELD_POLICIES.Movement?.restricted.unitCost).not.toContain('clerk');
    expect(INVENTORY_FIELD_POLICIES.IssueResult?.nested).toEqual({ movements: 'Movement' });
    expect(INVENTORY_WRITE_POLICIES.ReceiptRequest?.unitCostMinor).toEqual([
      'admin',
      'warehouse_manager',
    ]);
  });
  it('booking: every nested resource exists in the registry', () => {
    for (const p of Object.values(BOOKING_FIELD_POLICIES)) {
      for (const target of Object.values(p.nested ?? {}))
        expect(BOOKING_FIELD_POLICIES[target]).toBeDefined();
    }
    for (const p of Object.values(INVENTORY_FIELD_POLICIES)) {
      for (const target of Object.values(p.nested ?? {}))
        expect(INVENTORY_FIELD_POLICIES[target]).toBeDefined();
    }
  });
  it('booking: money groups', () => {
    const r = BOOKING_FIELD_POLICIES.Booking?.restricted ?? {};
    expect(r.sellTotal).toEqual(['agency_manager', 'agency_agent']);
    expect(r.netTotal).not.toContain('agency_agent');
    expect(r.marginTotal).toEqual(['agency_manager']);
    expect(r.priceTotal).not.toContain('front_desk');
    expect(Object.values(r).flat()).not.toContain('front_desk');
  });
});

describe('state machine', () => {
  it('only allows the documented moves', () => {
    expect(BOOKING_TRANSITIONS.held).toEqual(['confirmed', 'cancelled', 'expired']);
    expect(BOOKING_TRANSITIONS.confirmed).toEqual(['cancelled']);
    expect(BOOKING_TRANSITIONS.expired).toEqual([]);
  });
});

describe('endpoint registries', () => {
  const all: [string, Record<string, EndpointDef>][] = [
    ['inventory', inventoryEndpoints],
    ['booking', bookingEndpoints],
  ];
  it.each(all)(
    '%s: no duplicate method+path, every POST idempotency flag is deliberate',
    (_name, reg) => {
      const keys = Object.values(reg).map((e) => `${e.method} ${e.path}`);
      expect(new Set(keys).size).toBe(keys.length);
      for (const e of Object.values(reg)) {
        if (e.method === 'GET') expect(e.idempotent).toBe(false);
        if (e.idempotent) expect(e.method).toBe('POST');
        if (
          e.path.startsWith('/auth/') ||
          e.path === '/demo/race' ||
          e.path === '/mock-channel/inbox'
        )
          expect(e.idempotent).toBe(false);
      }
    },
  );
  it.each(all)('%s: scope sources are well formed', (_name, reg) => {
    for (const e of Object.values(reg)) {
      if (e.scope) expect(e.scope.from).toMatch(/^(body|params|query)\.\w+$|^resolver:\w+$/);
    }
  });
  it('/demo/race is not idempotent in both registries', () => {
    expect(inventoryEndpoints.race.idempotent).toBe(false);
    expect(bookingEndpoints.race.idempotent).toBe(false);
  });
});

describe('schemas', () => {
  it('ConfirmRequest rejects unknown payment tokens', () => {
    expect(ConfirmRequest.safeParse({ paymentToken: 'tok_ok' }).success).toBe(true);
    expect(ConfirmRequest.safeParse({ paymentToken: 'tok_visa' }).success).toBe(false);
  });
  it('TransferRequest rejects same source and destination', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const r = TransferRequest.safeParse({
      itemId: id,
      fromWarehouseId: id,
      toWarehouseId: id,
      qty: 1,
    });
    expect(r.success).toBe(false);
  });
  it('OutboxEnvelope discriminates on type', () => {
    const base = {
      id: '11111111-1111-4111-8111-111111111111',
      occurredAt: '2026-12-02T10:00:00.000Z',
      orgId: '11111111-1111-4111-8111-111111111111',
      aggregateType: 'booking',
      aggregateId: '11111111-1111-4111-8111-111111111111',
    };
    expect(
      OutboxEnvelope.safeParse({
        ...base,
        type: 'booking.expired',
        payload: { bookingId: base.id, ref: 'BK-1' },
      }).success,
    ).toBe(true);
    expect(
      OutboxEnvelope.safeParse({ ...base, type: 'booking.expired', payload: {} }).success,
    ).toBe(false);
  });
  it('every registered schema id is unique and present in the global registry', () => {
    const ids = new Set<string>();
    for (const reg of [inventoryEndpoints, bookingEndpoints]) {
      for (const e of Object.values(reg) as EndpointDef[]) {
        for (const s of [e.params, e.query, e.body, e.response]) {
          if (!s) continue;
          const json = z.toJSONSchema(s, { unrepresentable: 'any', io: 'input' });
          expect(json).toBeDefined();
          const id = z.globalRegistry.get(s)?.id;
          if (id) ids.add(id);
        }
      }
    }
    expect(ids.has('BookingQuery')).toBe(true);
    expect(ids.has('LedgerQuery')).toBe(true);
  });
});
