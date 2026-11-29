import assert from "node:assert/strict";
import test from "node:test";
import { orderedUnits } from "../src/inventory.ts";

test("单行与不存在的货号保持原有结果", () => {
  assert.equal(orderedUnits([{ sku: "rice", units: 9 }], "rice"), 9);
  assert.equal(orderedUnits([{ sku: "rice", units: 9 }], "tea"), 0);
  assert.equal(orderedUnits([], "tea"), 0);
});
