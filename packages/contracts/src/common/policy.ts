/** resource -> field policy. `restricted[field]` = roles that may see the field; other fields are visible to all. */
export interface FieldPolicy {
  restricted: Readonly<Record<string, readonly string[]>>;
  /** field name -> resource name used for the nested value (object or array). */
  nested?: Readonly<Record<string, string>>;
}
export type FieldPolicyRegistry = Readonly<Record<string, FieldPolicy>>;
/** request schema name -> field -> roles that may write it. */
export type WritePolicyRegistry = Readonly<
  Record<string, Readonly<Record<string, readonly string[]>>>
>;
/** role -> permission names. */
export type RolePermissionRegistry = Readonly<Record<string, readonly string[]>>;
