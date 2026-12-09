export interface R6RecordValue { r6RecordCount: number; r6RecordLabel: string; r6RecordFlag: boolean }
const r6Record: { [key: string]: R6RecordValue } = {};
export function r6RecordInit(key: string) {
  const selected = r6Record[key] ??= {r6RecordCount: 0, r6RecordLabel: "ready", r6RecordFlag: true};
  return selected.r6RecordCount;
}
export interface R6RecordOther { r6RecordCount: string }
export function r6RecordOther(value: R6RecordOther) { return value.r6RecordCount; }
