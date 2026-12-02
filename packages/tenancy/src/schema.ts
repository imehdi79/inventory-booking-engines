import { sql } from 'drizzle-orm';
import {
  check,
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const tstz = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/** Tenants. `kind` decides which app the org belongs to. RLS and grants live in sql/*.sql (CONTRACT section 2.1). */
export const organizations = pgTable(
  'organizations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('organizations_kind_check', sql`${t.kind} in ('company', 'hotel_group', 'agency')`),
  ],
);

/** `app_rw` can't SELECT `password_hash`: always select `publicUserColumns`, never a star select. */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id),
    email: text('email').notNull(),
    name: text('name').notNull(),
    passwordHash: text('password_hash').notNull(),
    demoCan: text('demo_can'),
    demoCannot: text('demo_cannot'),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('users_email_lower_idx').on(sql`lower(${t.email})`),
    index('users_org_id_idx').on(t.orgId),
  ],
);

/** Every users column except password_hash. Use as `db.select(publicUserColumns).from(users)`. */
export const publicUserColumns = {
  id: users.id,
  orgId: users.orgId,
  email: users.email,
  name: users.name,
  demoCan: users.demoCan,
  demoCannot: users.demoCannot,
  createdAt: users.createdAt,
};

/** Role names are plain text, validated by each app's role enum. A null scope means the role applies org-wide. */
export const roleAssignments = pgTable(
  'role_assignments',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id),
    role: text('role').notNull(),
    scopeType: text('scope_type'),
    scopeId: uuid('scope_id'),
    createdAt: tstz('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('role_assignments_scope_check', sql`(${t.scopeType} is null) = (${t.scopeId} is null)`),
    unique('role_assignments_user_role_scope_key')
      .on(t.userId, t.role, t.scopeType, t.scopeId)
      .nullsNotDistinct(),
    index('role_assignments_user_idx').on(t.userId),
  ],
);
