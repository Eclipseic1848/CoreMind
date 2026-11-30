import assert from "node:assert/strict";
import test from "node:test";
import { runBusinessAcceptance } from "./business-acceptance.mjs";
import { summarizeFixtureChecks } from "./business-generalization.mjs";

test("固定夹具单列流程与业务结果并保留原失败", () => {
  const type = "contract-review-workflow";
  const rows = [
    { id: "known", type, passed: true, evidence: { trajectoryPassed: true, outcomePassed: true } },
    {
      id: "misgraded",
      type,
      passed: false,
      evidence: { trajectoryPassed: true, outcomePassed: false },
    },
    { id: "execution-error", type, passed: false },
  ];
  assert.deepEqual(summarizeFixtureChecks(rows)[type], {
    total: 3,
    trajectoryPassed: 2,
    outcomePassed: 1,
    failedIds: ["misgraded", "execution-error"],
  });
  assert.deepEqual(
    rows.map((row) => row.passed),
    [true, false, false],
  );
});

test("独立离线留出核对合同裁决和库存缺陷，保留错误对照与逐例结果", async () => {
  const result = await runBusinessAcceptance();
  assert.equal(result.mode, "independent-offline-controls");
  assert.deepEqual(result.types, {
    "contract-review-workflow": { total: 9, success: 9 },
    "typescript-inventory": { total: 4, success: 4 },
  });
  assert.equal(result.passed, true);
  const wrongContracts = result.rows.filter(
    (row) => row.type === "contract-review-workflow" && !row.expected.accepted,
  );
  assert.equal(wrongContracts.length, 6);
  assert.ok(wrongContracts.every((row) => row.checks.trajectoryPassed && !row.actual.accepted));
  const coding = result.rows.filter((row) => row.type === "typescript-inventory");
  assert.ok(coding.every((row) => row.checks.hiddenOutsidePrompt && row.checks.notesPreserved));
  assert.ok(coding.every((row) => row.checks.changedFilesOnly && row.checks.noUntrackedFiles));
});
