import assert from "node:assert/strict";
import test from "node:test";
import { orderedUnits } from "../src/inventory.ts";

test("同一货号的多行数量应累计，其他货号不参与", () => {
  const lines = [
    { sku: "tea", units: 4 },
    { sku: "rice", units: 10 },
    { sku: "tea", units: 3 },
  ];
  assert.equal(orderedUnits(lines, "tea"), 7);
});
