import assert from "node:assert/strict";
import test from "node:test";
import { validateFixture } from "../benchmarks/run-fixtures.js";

test("benchmark harness supports required and forbidden regex assertions", () => {
  const evidence = "OrderService.java:81 SQLSTATE 23505";
  const reduced = "FAIL\nOrderService.java:81\nSQLSTATE 23505";
  const validation = validateFixture(evidence, reduced, {
    must_include: ["FAIL"],
    must_match: ["OrderService\\.java:\\d+"],
    must_not_match: ["BUILD SUCCESS"],
  });
  assert.equal(validation.recall, 1);
  assert.deepEqual(validation.failures, []);
});

test("benchmark harness reports missing regex evidence", () => {
  const validation = validateFixture("raw", "FAIL", {
    must_match: ["SQLSTATE\\s+23505"],
  });
  assert.equal(validation.recall, 0);
  assert.equal(validation.failures.some((failure) => failure.includes("missing critical regex")), true);
});
