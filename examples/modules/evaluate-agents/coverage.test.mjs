import assert from "node:assert/strict";
import test from "node:test";
import { coverageGaps } from "./coverage.mjs";

test("缺失整类、重复输入或不足三十条都不能满足覆盖门槛", () => {
  const type = "knowledge.retrieval";
  const rows = Array.from({ length: 30 }, (_, input) => ({ type, input }));
  assert.deepEqual(coverageGaps("retrieval", []), [{ type, distinctInputs: 0 }]);
  assert.deepEqual(coverageGaps("retrieval", [...rows.slice(1), rows[1]]), [
    { type, distinctInputs: 29 },
  ]);
  assert.deepEqual(coverageGaps("retrieval", rows), []);
  assert.deepEqual(
    coverageGaps("retrieval", [
      { type, input: { a: 1, b: 2 } },
      { type, input: { b: 2, a: 1 } },
    ]),
    [{ type, distinctInputs: 1 }],
  );
  assert.throws(() => coverageGaps("retrieval", [{ type: "unexpected", input: 1 }]));
});
