import { Parent as Base } from './guard-related.js';
export class RemoteChild extends Base { inheritedGuardValue = 4; }
export const child = new RemoteChild();
export const read = child.inheritedGuardValue;
