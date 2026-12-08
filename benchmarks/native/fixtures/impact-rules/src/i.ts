import { z } from "zod";
import * as local from "./a.js";
export interface Base { id: string; name: string; }
export interface Extra { flag: boolean; name: string; }
export type Doc = z.infer<typeof local> & { id: string };
export type Both = Base & Extra;
export function f(d: Doc, b: Both, e: NodeJS.ErrnoException, l: local.C): string {
  return d.id + b.id + b.flag + b.name + e.code + l.id;
}
