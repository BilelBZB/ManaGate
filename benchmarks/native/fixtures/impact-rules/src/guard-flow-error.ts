export class R7Failure extends Error { constructor(readonly r7Cause: string) { super(r7Cause); } }
