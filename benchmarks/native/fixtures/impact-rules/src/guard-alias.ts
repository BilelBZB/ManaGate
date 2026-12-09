export class AliasOwner { r6AliasField = 1; }
export interface AliasOther { r6AliasField: string }
export function aliasRead(x: any, other: AliasOther) {
  const alias = x;
  if (alias instanceof AliasOwner) return alias.r6AliasField + other.r6AliasField;
  return 0;
}
export function guardProperty(x: any) {
  return x.r6AliasField;
}
