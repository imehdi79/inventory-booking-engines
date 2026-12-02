import type { Type } from '@nestjs/common';
import type { UserDirectory } from './auth.js';
import type { FieldPolicyRegistry, WritePolicyRegistry } from './field-policy.js';
import type { RolePermissionRegistry, ScopeResolver } from './permissions.js';

export interface TenancyModuleOptions {
  appName: string;
  roles: readonly string[];
  permissions: RolePermissionRegistry;
  fieldPolicies: FieldPolicyRegistry;
  writePolicies: WritePolicyRegistry;
  scopeResolvers: Readonly<Record<string, ScopeResolver>>;
  /** Default: PgUserDirectory. */
  userDirectory?: Type<UserDirectory>;
}

/** DI token for the options passed to `TenancyModule.forRoot`. */
export const TENANCY_OPTIONS: unique symbol = Symbol('TENANCY_OPTIONS');
