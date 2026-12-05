import test from "node:test";
import assert from "node:assert/strict";
import {report} from "./report.mjs";

test("the public daily workstation report includes only occupied minutes", () => {
  const records = [
    {id:"x", revision:2, station:"B", start:10, end:20},
    {id:"x", revision:1, station:"A", start:0, end:15},
    {id:"y", revision:1, station:"B", start:16, end:26}
  ];
  assert.deepEqual(report(records, 12, 24), [{station:"B", minutes:12}], "P3_PUBLIC_occupancy");
});
