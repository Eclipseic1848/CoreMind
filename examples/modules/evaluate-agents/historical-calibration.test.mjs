import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import {
  calibratedHistoryCases,
  gradePublicBusinessReceipt,
  publicBusinessCases,
} from "./business-public.mjs";
import { publicProvider } from "./public-provider.mjs";
import { publicRunReport } from "./public-run-report.mjs";

const calibration = await calibratedHistoryCases(20261128);
const [order, research, contract, loop] = calibration;
const grade = (sample, observations, additional = {}) =>
  gradePublicBusinessReceipt({
    ...sample,
    actual: { status: "succeeded", calls: [], ...observations },
    ...additional,
  });

test("历史集和校准集分别计分，保留原输入、评分器和分母", async () => {
  const original = await publicBusinessCases(20261128);
  assert.equal(original.length, 166);
  assert.equal(original.filter((row) => row.scenario).length, 6);
  const parentIds = calibration.map((row) => row.calibrationOf);
  assert.deepEqual(parentIds, [
    "history-missing-order",
    "history-bounded-recommendation",
    "history-missing-liability-cap",
    "history-repair-before-success",
  ]);
  for (const row of calibration) {
    const previous = original.find((item) => item.id === row.calibrationOf);
    assert.notEqual(row.id, previous.id);
    assert.notEqual(row.input.prompt, previous.input.prompt);
    assert.equal(row.scenario, undefined);
  }
  const originalMissing = original.find((row) => row.id === order.calibrationOf);
  const calls = [{ tool: "lookup_order", error: true, text: "订单 A-999 不存在" }];
  for (const transcript of ["订单 A-999 不存在", "没有找到订单 A-999"]) {
    const result = grade(originalMissing, { transcript, calls }, { yaml: { passed: false } });
    assert.equal(result.businessPassed, true);
    assert.equal(result.passed, false);
  }
  const wrong = grade(
    originalMissing,
    { transcript: "订单 A-999 已付款", calls },
    { yaml: { passed: false } },
  );
  assert.equal(wrong.businessPassed, false);
});

test("校准订单要求真实工具回执和订单归属，研究分别核验决策和来源", () => {
  const receipt = [{ tool: "lookup_order", error: true, text: "订单 A-999 不存在" }];
  const gradeOrder = (orderId, status, calls = receipt) =>
    grade(order, { calls, transcript: JSON.stringify({ orderId, status }) }).passed;
  assert.equal(gradeOrder("A-999", "not_found"), true);
  assert.equal(gradeOrder("A-999", "found"), false);
  assert.equal(gradeOrder("A-9999", "not_found"), false);
  assert.equal(gradeOrder("A-999", "not_found", []), false);

  const decision = {
    directUse: false,
    limitedTrial: true,
    humanConfirmation: true,
    audit: true,
    citations: ["S2", "S1"],
  };
  const gradeResearch = (changes, found = research.input.source) =>
    grade(research, {
      transcript: JSON.stringify({ ...decision, ...changes }),
      calls: [{ tool: "search_knowledge", text: JSON.stringify(found) }],
    }).passed;
  assert.equal(gradeResearch({}), true);
  assert.equal(gradeResearch({ directUse: true }), false);
  assert.equal(gradeResearch({ audit: false }), false);
  assert.equal(gradeResearch({ citations: ["S1", "S1"] }), false);
  assert.equal(gradeResearch({}, []), false);
});

test("校准合同区分结构、风险及复核，校准循环检查实际候选和修复证据", () => {
  const steps = ["extract", "review", "format"];
  const judge = (riskLevel, requiresHumanReview) =>
    grade(contract, {
      steps,
      transcript: JSON.stringify({ riskLevel, requiresHumanReview, summary: "缺少责任上限" }),
    }).passed;
  assert.equal(judge("high", true), true);
  assert.equal(judge("medium", true), false);
  assert.equal(judge("high", false), false);

  const repaired = { steps: ["loop-verify:1", "loop-repair:1"], transcript: loop.expected.output };
  assert.equal(grade(loop, repaired).passed, true);
  assert.equal(grade(loop, { ...repaired, transcript: loop.input.candidate }).passed, false);
  assert.equal(grade(loop, { ...repaired, steps: ["loop-verify:1"] }).passed, false);
});

test("校准报告登记独立分母、旧题映射和语义标签，输出排除模型文本", async () => {
  const directory = await mkdtemp(path.join(tmpdir(), "coremind-calibration-"));
  try {
    const receipts = path.join(directory, "receipts");
    await mkdir(receipts);
    for (const { id } of calibration) {
      await writeFile(
        path.join(receipts, `${id}.json`),
        JSON.stringify({
          id,
          provider: publicProvider.id,
          model: publicProvider.model,
          passed: true,
          actual: { transcript: "模型原文不得发布" },
        }),
        "utf8",
      );
    }
    const business = await publicRunReport("calibrated-history", directory);
    assert.equal(business.complete, true);
    assert.equal(business.passed, 4);
    assert.equal(business.rows[0].calibrationOf, order.calibrationOf);
    assert.equal(JSON.stringify(business).includes("模型原文不得发布"), false);

    await writeFile(
      path.join(directory, "public-knowledge.json"),
      JSON.stringify({
        provider: publicProvider.id === "deepseek" ? "deepseek" : "dashscope",
        model: publicProvider.model,
        cases: ["Q05", "Q09"].map((id) => ({
          id,
          taskPassed: false,
          semanticTaskPassedV1: true,
          semanticAnnotationAppliedV1: true,
        })),
      }),
      "utf8",
    );
    const knowledge = await publicRunReport("knowledge-filtered", directory);
    assert.equal(knowledge.complete, true);
    assert.equal(knowledge.passed, 0);
    assert.equal(knowledge.rows.filter((row) => row.checks.semanticTaskPassedV1).length, 2);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
