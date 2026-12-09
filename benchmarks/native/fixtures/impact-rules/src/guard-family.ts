export class R7Root { r7Inherited = 1; }
export class R7Override extends R7Root { r7Inherited = 2; }
export class R7Plain extends R7Root {}
export function r7ReadPlain(p: R7Plain) { return p.r7Inherited; }
export class R7Stranger { r7Inherited = 3; }
export function r7ReadStranger(s: R7Stranger) { return s.r7Inherited; }
export interface R7Left { r7Diamond: number }
export interface R7Right { r7Diamond: number }
export class R7Both implements R7Left, R7Right { r7Diamond = 1; }
export function r7ReadRight(r: R7Right) { return r.r7Diamond; }
export class R7StaticBase { static r7StaticName = 1; }
export class R7StaticChild extends R7StaticBase { r7StaticName = 2; }
