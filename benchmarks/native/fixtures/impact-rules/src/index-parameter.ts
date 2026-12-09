export const r6IndexKey = "outside";
export type R6IndexA = { [r6IndexKey: string]: number };
export interface R6IndexB { [r6IndexKey: string]: string }
export type R6IndexC = { [r6IndexNumber: number]: boolean };
export type R6IndexTypeQuery = { [r6IndexDependent: string]: typeof r6IndexDependent };
export const r6IndexOutside = r6IndexKey;
