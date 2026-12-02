import { addDays, applyBps, localDate, type PaymentToken } from '@repo/contracts';
import { createPool } from '@repo/server-kit';
import { hashPassword, runInTenantTx } from '@repo/tenancy';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { isoWeekday } from '../ari/ari.service.js';
import { systemClock, type Actor } from '../common/actor.js';
import { BookingService } from '../bookings/booking.service.js';
import {
  agencySettings,
  allotmentNights,
  contracts,
  organizations,
  properties,
  ratePlanNights,
  ratePlans,
  roleAssignments,
  roomNights,
  roomTypes,
  users,
} from '../db/schema.js';
import { PaymentProvider } from '../payments/payment-provider.js';
import { CONTRACT, ORG, PROPERTY, USER, seedId } from './ids.js';

export const DEMO_PASSWORD = 'demo-pass-2026';

interface RoomSpec {
  code: string;
  name: string;
  rooms: number;
  price: number;
  occupancy: number;
}
interface PropertySpec {
  id: string;
  orgId: string;
  code: string;
  name: string;
  tz: string;
  nights: number;
  rooms: RoomSpec[];
}

const PROPERTIES: PropertySpec[] = [
  {
    id: PROPERTY.quay,
    orgId: ORG.larkspur,
    code: 'LQ',
    name: 'Larkspur Quay',
    tz: 'Europe/Lisbon',
    nights: 120,
    rooms: [
      { code: 'STD', name: 'Standard Double', rooms: 60, price: 12000, occupancy: 2 },
      { code: 'SUP', name: 'Superior Double', rooms: 10, price: 16500, occupancy: 2 },
      { code: 'STE', name: 'Suite', rooms: 3, price: 29000, occupancy: 4 },
      { code: 'FAM', name: 'Family Room', rooms: 4, price: 21000, occupancy: 4 },
    ],
  },
  {
    id: PROPERTY.pines,
    orgId: ORG.larkspur,
    code: 'LP',
    name: 'Larkspur Pines',
    tz: 'Europe/Vienna',
    nights: 120,
    rooms: [
      { code: 'STD', name: 'Standard Double', rooms: 15, price: 11000, occupancy: 2 },
      { code: 'SUP', name: 'Superior Double', rooms: 8, price: 15000, occupancy: 2 },
      { code: 'CHL', name: 'Chalet Suite', rooms: 2, price: 34000, occupancy: 5 },
    ],
  },
  {
    id: PROPERTY.corvid,
    orgId: ORG.corvid,
    code: 'CV',
    name: 'Corvid Inn Riverside',
    tz: 'Europe/Berlin',
    nights: 30,
    rooms: [
      { code: 'DBL', name: 'Double Room', rooms: 10, price: 9500, occupancy: 2 },
      { code: 'SUP', name: 'Superior Room', rooms: 4, price: 13000, occupancy: 3 },
    ],
  },
];

const USERS = [
  [
    USER.hana,
    ORG.larkspur,
    'Hana Admin',
    'hana@larkspur.example',
    'hotel_admin',
    'Everything for Larkspur, incl. cancelling bookings.',
    'Never sees agency sell prices or margins.',
  ],
  [
    USER.rafael,
    ORG.larkspur,
    'Rafael Revenue',
    'rafael@larkspur.example',
    'revenue_manager',
    'ARI, contracts and allotments; sees net.',
    'Cannot cancel bookings; no sell or margin.',
  ],
  [
    USER.fiona,
    ORG.larkspur,
    'Fiona Desk',
    'fiona@larkspur.example',
    'front_desk',
    'Sees bookings and guests.',
    'No money fields at all; cannot edit ARI.',
  ],
  [
    USER.maya,
    ORG.bluefin,
    'Maya Manager',
    'maya@bluefin.example',
    'agency_manager',
    'Books and cancels; sees net, sell and margin.',
    'Cannot edit hotel ARI.',
  ],
  [
    USER.alex,
    ORG.bluefin,
    'Alex Agent',
    'alex@bluefin.example',
    'agency_agent',
    'Searches and books; sees the sell price.',
    'No net or margin; cannot cancel.',
  ],
  [
    USER.theo,
    ORG.wanderlark,
    'Theo Manager',
    'theo@wanderlark.example',
    'agency_manager',
    'Books from free sale only.',
    'Cannot see Bluefin’s contract or allotment.',
  ],
  [
    USER.olga,
    ORG.corvid,
    'Olga Admin',
    'olga@corvid.example',
    'hotel_admin',
    'Everything for Corvid.',
    'Sees nothing of Larkspur.',
  ],
] as const;

const chunks = <T>(rows: T[], size = 400): T[][] =>
  Array.from({ length: Math.ceil(rows.length / size) }, (_, i) =>
    rows.slice(i * size, (i + 1) * size),
  );

/** The weekday rules of CONTRACT 10.2, applied to one base-rate night. */
function nightRule(
  p: string,
  room: string,
  night: string,
): { weekend: boolean; minLos: number; cta: boolean; ctd: boolean } {
  const wd = isoWeekday(night);
  return {
    weekend: wd === 5 || wd === 6,
    minLos: p === 'LQ' && room === 'STD' && wd === 5 ? 2 : 1,
    cta: p === 'LQ' && room === 'SUP' && wd === 7,
    ctd: p === 'LP' && room === 'STD' && wd === 1,
  };
}

export interface SeedOptions {
  ownerUrl: string;
  /** app_rw URL: bookings go through the real services as app_rw. */
  rwUrl: string;
  now?: Date;
}

export async function seedDatabase(opts: SeedOptions): Promise<void> {
  if (process.env.DEMO_MODE !== 'true') throw new Error('Seeding needs DEMO_MODE=true (A-21)');
  const now = opts.now ?? new Date();
  const ownerPool = createPool(opts.ownerUrl, { max: 2, applicationName: 'booking-seed' });
  const rwPool = createPool(opts.rwUrl, { max: 4, applicationName: 'booking-seed-rw' });
  const pspPool = createPool(opts.rwUrl, { max: 2, applicationName: 'booking-seed-psp' });
  try {
    const owner = drizzle(ownerPool);
    await seedReferenceData(owner, now);
    const rw = drizzle(rwPool);
    await seedBookings(rw, new BookingService(systemClock, new PaymentProvider(pspPool), 600), now);
  } finally {
    await Promise.all([ownerPool.end(), rwPool.end(), pspPool.end()]);
  }
}

async function seedReferenceData(db: NodePgDatabase, now: Date): Promise<void> {
  await db.insert(organizations).values([
    { id: ORG.larkspur, name: 'Larkspur Hotel Group', kind: 'hotel_group' },
    { id: ORG.corvid, name: 'Corvid Inns', kind: 'hotel_group' },
    { id: ORG.bluefin, name: 'Bluefin Travel', kind: 'agency' },
    { id: ORG.wanderlark, name: 'Wanderlark Tours', kind: 'agency' },
  ]);
  await db.insert(agencySettings).values([
    { orgId: ORG.bluefin, markupBps: 1200, currency: 'EUR' },
    { orgId: ORG.wanderlark, markupBps: 1500, currency: 'EUR' },
  ]);
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  await db.insert(users).values(
    USERS.map(([id, orgId, name, email, , demoCan, demoCannot]) => ({
      id,
      orgId,
      name,
      email,
      passwordHash,
      demoCan,
      demoCannot,
    })),
  );
  await db
    .insert(roleAssignments)
    .values(USERS.map(([userId, orgId, , , role]) => ({ userId, orgId, role })));

  // Distinct created_at values keep "the first property" deterministic (race demo, lists).
  await db.insert(properties).values(
    PROPERTIES.map((p, i) => ({
      id: p.id,
      orgId: p.orgId,
      code: p.code,
      name: p.name,
      timeZone: p.tz,
      currency: 'EUR',
      createdAt: new Date(now.getTime() + i),
    })),
  );

  const nextFriday = (from: string): string => {
    let d = addDays(from, 1);
    while (isoWeekday(d) !== 5) d = addDays(d, 1);
    return d;
  };
  const roomIds = new Map<string, string>();
  const planIds = new Map<string, { bar: string; nonref: string }>();
  for (const p of PROPERTIES) {
    const today = localDate(p.tz, now);
    const bar = seedId(`plan:${p.code}:BAR`);
    const nonref = seedId(`plan:${p.code}:NONREF`);
    planIds.set(p.code, { bar, nonref });
    await db.insert(ratePlans).values([
      {
        id: bar,
        orgId: p.orgId,
        propertyId: p.id,
        code: 'BAR',
        name: 'Best Available Rate',
        cancellationPolicy: 'FLEX_2D_FIRST_NIGHT',
      },
      {
        id: nonref,
        orgId: p.orgId,
        propertyId: p.id,
        code: 'NONREF',
        name: 'Non-refundable',
        cancellationPolicy: 'NON_REFUNDABLE',
        parentRatePlanId: bar,
        derivedAdjustmentBps: -1000,
      },
    ]);
    const stopSellNight = p.code === 'LQ' ? nextFriday(today) : null;
    for (const r of p.rooms) {
      const id = seedId(`roomtype:${p.code}:${r.code}`);
      roomIds.set(`${p.code}:${r.code}`, id);
      await db.insert(roomTypes).values({
        id,
        orgId: p.orgId,
        propertyId: p.id,
        code: r.code,
        name: r.name,
        maxOccupancy: r.occupancy,
      });
      const nights = Array.from({ length: p.nights }, (_, i) => addDays(today, i));
      const withAllotment = p.code === 'LQ' && r.code === 'STD'; // Bluefin: 2 rooms every night
      for (const part of chunks(nights)) {
        await db.insert(roomNights).values(
          part.map((night) => ({
            orgId: p.orgId,
            propertyId: p.id,
            roomTypeId: id,
            night,
            total: r.rooms,
            allotted: withAllotment ? 2 : 0,
            stopSell: p.code === 'LQ' && r.code === 'STE' && night === stopSellNight,
          })),
        );
        await db.insert(ratePlanNights).values(
          part.map((night) => {
            const rule = nightRule(p.code, r.code, night);
            return {
              orgId: p.orgId,
              propertyId: p.id,
              ratePlanId: bar,
              roomTypeId: id,
              night,
              priceMinor: rule.weekend ? applyBps(r.price, 2000) : r.price,
              minLos: rule.minLos,
              cta: rule.cta,
              ctd: rule.ctd,
            };
          }),
        );
      }
    }
  }

  await db.insert(contracts).values([
    {
      id: CONTRACT.bluefinQuay,
      orgId: ORG.larkspur,
      agencyOrgId: ORG.bluefin,
      propertyId: PROPERTY.quay,
      discountBps: 1500,
      allowsFreeSale: true,
      releaseDays: 7,
    },
    {
      id: CONTRACT.bluefinPines,
      orgId: ORG.larkspur,
      agencyOrgId: ORG.bluefin,
      propertyId: PROPERTY.pines,
      discountBps: 1000,
      allowsFreeSale: true,
      releaseDays: 0,
    },
    {
      id: CONTRACT.wanderlarkQuay,
      orgId: ORG.larkspur,
      agencyOrgId: ORG.wanderlark,
      propertyId: PROPERTY.quay,
      discountBps: 1000,
      allowsFreeSale: true,
      releaseDays: 0,
    },
    {
      id: CONTRACT.wanderlarkCorvid,
      orgId: ORG.corvid,
      agencyOrgId: ORG.wanderlark,
      propertyId: PROPERTY.corvid,
      discountBps: 800,
      allowsFreeSale: true,
      releaseDays: 0,
    },
  ]);
  const quayToday = localDate('Europe/Lisbon', now);
  const stdQuay = roomIds.get('LQ:STD') as string;
  await db.insert(allotmentNights).values(
    Array.from({ length: 120 }, (_, i) => ({
      orgId: ORG.larkspur,
      agencyOrgId: ORG.bluefin,
      contractId: CONTRACT.bluefinQuay,
      roomTypeId: stdQuay,
      night: addDays(quayToday, i),
      allotted: 2,
    })),
  );
}

const actorOf = (orgId: string, userId: string, kind: 'agency', role: string): Actor => ({
  orgId,
  userId,
  orgKind: kind,
  roles: [role],
});

/** Bookings go through the real services (hold, confirm, cancel), so counters, events and outbox rows are real. */
async function seedBookings(rw: NodePgDatabase, svc: BookingService, now: Date): Promise<void> {
  const [quay, pines, corvid] = PROPERTIES as [PropertySpec, PropertySpec, PropertySpec];
  const maya = actorOf(ORG.bluefin, USER.maya, 'agency', 'agency_manager');
  const theo = actorOf(ORG.wanderlark, USER.theo, 'agency', 'agency_manager');

  const book = async (
    who: Actor,
    p: PropertySpec,
    room: string,
    plan: 'bar' | 'nonref',
    offset: number,
    nights: number,
    rooms: number,
    guest: string,
    token: PaymentToken | null = 'tok_ok',
    cancel = false,
  ): Promise<void> => {
    const checkIn = addDays(localDate(p.tz, now), offset);
    const ctx = { orgId: who.orgId, userId: who.userId };
    const held = await runInTenantTx(rw, ctx, (tx) =>
      svc.hold(tx, who, {
        propertyId: p.id,
        roomTypeId: seedId(`roomtype:${p.code}:${room}`),
        ratePlanId: seedId(`plan:${p.code}:${plan === 'bar' ? 'BAR' : 'NONREF'}`),
        checkIn,
        checkOut: addDays(checkIn, nights),
        rooms,
        guestName: guest,
      }),
    );
    if (token) await runInTenantTx(rw, ctx, (tx) => svc.confirm(tx, who, held.id, token));
    if (cancel) await runInTenantTx(rw, ctx, (tx) => svc.cancel(tx, who, held.id));
  };

  await book(maya, quay, 'STD', 'bar', 14, 2, 1, 'Ines Costa');
  await book(maya, quay, 'FAM', 'bar', 21, 3, 1, 'Jonas Weber');
  await book(maya, quay, 'STD', 'nonref', 30, 2, 1, 'Marta Silva', 'tok_ok', true); // cancelled with a full-stay penalty
  await book(maya, pines, 'CHL', 'bar', 7, 1, 2, 'Group Brandl'); // sells out CHL on today + 7
  await book(theo, quay, 'STD', 'bar', 12, 2, 1, 'Luca Ferri');
  await book(theo, corvid, 'DBL', 'bar', 5, 2, 1, 'Anke Vogel');
}
