export class FieldOwner { r6GuardedField = "yes"; }
export interface FieldOther { r6GuardedField: number }
export class Container {
  content: unknown;
  read() { if (this.content instanceof FieldOwner) return this.content.r6GuardedField; return ""; }
}
export function otherRead(x: FieldOther, untyped: any) { return x.r6GuardedField + untyped.r6GuardedField; }
