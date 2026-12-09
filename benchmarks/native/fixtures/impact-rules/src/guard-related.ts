export class Parent { inheritedGuardValue = 1; }
export class Child extends Parent { inheritedGuardValue = 2; }
export function readParent(x: unknown) {
  if (x instanceof Parent) return x.inheritedGuardValue;
  return 0;
}
export interface Shape { implementedGuardValue: number }
export class ShapeImpl implements Shape { implementedGuardValue = 1; }
function isShape(v: unknown): v is Shape { return true; }
export function readShape(x: unknown) {
  if (isShape(x)) return x.implementedGuardValue;
  return 0;
}
export class Stable { assertedGuardValue = 1; }
function assertOther(x: any): asserts x is { assertedGuardValue: string } {}
export function afterAssertion(x: unknown) {
  if (x instanceof Stable) { return (assertOther(x), x.assertedGuardValue); }
  return 0;
}
export class Independent { inheritedGuardValue = 3; }
export function readIndependent(x: Independent) { return x.inheritedGuardValue; }
