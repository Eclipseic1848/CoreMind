import assert from "node:assert/strict";
import test from "node:test";
import { coverageGaps } from "./coverage.mjs";

const type = "knowledge.retrieval";
const categories = [
  "paraphrase",
  "scope-denied",
  "effective-date",
  "scope-and-date",
  "no-evidence",
  "withdrawn",
];
const rows = Array.from({ length: 30 }, (_, input) => ({
  type,
  input,
  category: categories[input % categories.length],
}));

test("缺失整类、重复输入或不足三十条都不能满足覆盖门槛", () => {
  assert.deepEqual(coverageGaps("retrieval", []), [
    { type, distinctInputs: 0, missingCategories: categories },
  ]);
  assert.deepEqual(coverageGaps("retrieval", [...rows.slice(1), rows[1]]), [
    { type, distinctInputs: 29, missingCategories: [] },
  ]);
  assert.deepEqual(coverageGaps("retrieval", rows), []);
  assert.deepEqual(
    coverageGaps("retrieval", [
      { type, input: { a: 1, b: 2 } },
      { type, input: { b: 2, a: 1 } },
    ]),
    [{ type, distinctInputs: 1, missingCategories: categories }],
  );
  assert.throws(() => coverageGaps("retrieval", [{ type: "unexpected", input: 1 }]));
});

test("三十个不同输入仍须覆盖本类型承诺的场景", () => {
  const normalOnly = rows.map((row) => ({ ...row, category: "paraphrase" }));
  assert.deepEqual(coverageGaps("retrieval", normalOnly), [
    { type, distinctInputs: 30, missingCategories: categories.slice(1) },
  ]);
});
