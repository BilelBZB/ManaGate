import * as ns from "./namespace-export.js";
import {r6NsRead as renamed} from "./namespace-export.js";
export function r6NsUse(p: ns.R6NsType) { return ns.r6NsRead(p) + renamed(p) + ns.r6NsValue.r6NsField; }
export function shadow(ns: {r6NsValue:number}) { return ns.r6NsValue; }
import { missing } from "r6-unavailable-types";
export type R6NsOpaqueContext = missing.Infer<typeof ns>;
