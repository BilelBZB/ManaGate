export interface R6IncompatibleValue { r6BadRecordCount: number }
const bad: { [key: string]: R6IncompatibleValue } = {};
export function badValue(key: string) { return (bad[key] ??= {r6BadRecordCount: "wrong"}).r6BadRecordCount; }
export interface R6ExtraValue { r6ExtraRecordCount: number }
const extra: { [key: string]: R6ExtraValue } = {};
export function extraValue(key: string) { return (extra[key] ??= {r6ExtraRecordCount: 0, other: true}).r6ExtraRecordCount; }
export interface R6AliasedValue { r6AliasedRecordCount: number }
const aliased: { [key: string]: R6AliasedValue } = {};
const escaped = aliased;
export function aliasValue(key: string) { return (aliased[key] ??= {r6AliasedRecordCount: 0}).r6AliasedRecordCount; }
