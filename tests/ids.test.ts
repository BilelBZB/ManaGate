import assert from "node:assert/strict";
import test from "node:test";
import { createShortId } from "../src/core/storage/ids.js";

test("short IDs avoid ambiguous characters", () => {
  for (let i = 0; i < 100; i += 1) {
    const id = createShortId();
    assert.match(id, /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/);
    assert.doesNotMatch(id, /[01IO]/);
  }
});
