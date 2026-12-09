export class MutatedFieldOwner { r6MutatedField = "a"; }
export class OtherFieldOwner { r6MutatedField = 1; }
export class MutatedContainer {
  content: any;
  read() { if (this.content instanceof MutatedFieldOwner) { this.content = new OtherFieldOwner(); return this.content.r6MutatedField; } return ""; }
}
export class GetterOwner { r6GetterField = 1; }
export class GetterContainer {
  get content(): any { return {}; }
  read() { if (this.content instanceof GetterOwner) return this.content.r6GetterField; return 0; }
}
export class UnprovedAliasOwner { r6UnprovedAlias = 1; }
export function mutableAlias(x: any) { let a = x; if (a instanceof UnprovedAliasOwner) return a.r6UnprovedAlias; return 0; }
