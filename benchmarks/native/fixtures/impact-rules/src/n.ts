import * as local from "./a.js";
import * as ts from "typescript";
export function g(c: local.C, k: ts.Node): string {
  local.f(c);
  return c.id + k.kind + local.m.id;
}
