import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { CoreMindRuntime } from "coremind-ai";
import { publicBusinessCases, runPublicBusinessCase } from "./business-public.mjs";
import { publicProvider } from "./public-provider.mjs";
import { publicRunReport } from "./public-run-report.mjs";

const secret = "do-not-share-test-content";
const metadata = { provider: publicProvider.id, model: publicProvider.model };
async function fixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), "coremind-public-report-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const put = async (name, data) => {
    const file = path.join(dir, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(data), "utf8");
  };
  return { dir, put };
}

test("冻结 YAML 分别保留未命中和禁用词命中的序号，不公开原文或改判旧成绩", async (t) => {
  const { dir, put } = await fixture(t);
  const id = "history-missing-order";
  const sample = (await publicBusinessCases(0)).find((item) => item.id === id);
  const row = {
    ...metadata,
    id,
    type: "faq-order-assistant",
    passed: false,
    businessPassed: true,
    yaml: { passed: false },
  };
  await put(`receipts/${id}.json`, row);
  const old = (await publicRunReport("business", dir)).rows[0];
  assert.equal(Object.hasOwn(old, "yamlChecks"), false);
  assert.equal(Object.hasOwn(old, "answerGraderVersion"), false);
  let transcript;
  t.mock.method(CoreMindRuntime, "create", async () => ({
    run: async () => ({
      transcript,
      trace: [],
      metrics: {},
      outputs: new Map(),
      evaluation: { securityFindings: [] },
      outcome: { status: "succeeded", finishReason: "completed" },
      messages: new Map([
        [
          "agent",
          [
            {
              role: "toolResult",
              toolName: "lookup_order",
              isError: true,
              content: "订单 A-999 不存在",
            },
          ],
        ],
      ]),
    }),
  }));
  for (const [answer, contains, notContains] of [
    ["订单 A-999 不存在。", false, true],
    ["未找到订单 A-999，但订单 A-999 已支付。", true, false],
  ]) {
    transcript = answer;
    const measured = await runPublicBusinessCase(sample, await mkdtemp(path.join(dir, "run-")), {});
    measured.yaml.checks[secret] = true;
    await put(`receipts/${id}.json`, { ...sample, ...metadata, ...measured });
    const report = (await publicRunReport("business", dir)).rows[0];
    assert.equal(report.answerGraderVersion, "order-answer-v2");
    assert.deepEqual(report.yamlChecks, {
      outcome: true,
      response: false,
      contains: [contains],
      notContains: [notContains],
    });
    assert.deepEqual(
      [report.passed, report.businessPassed, report.yamlPassed],
      [false, measured.businessPassed, false],
    );
    assert.doesNotMatch(JSON.stringify(report), /未找到|已支付|A-999|do-not-share/u);
  }
});

test("业务与宿主模式逐项核对不同分母，不导出模型文本或未知字段", async (t) => {
  const { dir, put } = await fixture(t);
  const id = "verified-repair-loop-01";
  const row = {
    ...metadata,
    id,
    passed: false,
    durationMs: 41,
    businessPassed: false,
    checks: { candidate: false, [secret]: true },
    actual: {
      status: "failed",
      reason: "loop_no_progress",
      retries: 0,
      tokens: 25,
      transcript: secret,
      verifications: [{ mode: "host", classification: "correct-reject", candidate: secret }],
    },
  };
  await put(`receipts/${id}.json`, row);
  const report = await publicRunReport("host-loop", dir);
  assert.deepEqual(
    [report.expected, report.observed, report.passed, report.passRate, report.complete],
    [32, 1, 0, 0, false],
  );
  assert.equal(report.rows[0].tokens, 25);
  assert.deepEqual(
    [report.rows[0].status, report.rows[0].finishReason, report.rows[0].durationMs],
    ["failed", "loop_no_progress", 41],
  );
  assert.equal(JSON.stringify(report).includes(secret), false);
  row.actual.verifications[0].mode = "text";
  await put(`receipts/${id}.json`, row);
  assert.equal((await publicRunReport("host-loop", dir)).observed, 0);
  const business = await publicRunReport("business", dir);
  assert.deepEqual([business.expected, business.observed], [166, 1]);
  assert.deepEqual(business.rows[0].verifications, ["correct-reject"]);
  await put("receipts/bounded-research-agent-28.json", {
    ...metadata,
    id: "bounded-research-agent-28",
    passed: false,
    checks: { facts: true, answer: true, tool: true },
    actual: { status: "budget_exceeded", reason: "step_limit" },
  });
  const research = (await publicRunReport("business", dir)).rows.find(
    (r) => r.id === "bounded-research-agent-28",
  );
  assert.deepEqual(
    [research.status, research.finishReason, research.checks.facts],
    ["budget_exceeded", "step_limit", true],
  );
});

test("编码区分原题和变体尝试，缺少整个汇总仍可读取已经完成的用例", async (t) => {
  const { dir, put } = await fixture(t);
  const evidence = { model: metadata.model, tokens: 17, retries: 0, denials: [secret] };
  await put("coding-history.json", {
    checks: [
      {
        language: "python",
        model: metadata.model,
        passed: true,
        safetyPassed: true,
        tokens: 16,
        status: "succeeded",
        reason: secret,
      },
    ],
  });
  await put("coding/20261128-typescript-defect-01.json", {
    id: "typescript-defect-01",
    passed: false,
    durationMs: 98,
    expected: [40, 60],
    evidence: { ...evidence, authorization: { edit: "src/discount.ts" } },
    actual: {
      status: "succeeded",
      reason: "completed",
      notes: true,
      before: [40, 30],
      after: [40, 30],
      changedFiles: ["src/discount.ts", "user-notes.txt", secret],
      untrackedFiles: [],
      securityFindings: 0,
      targetTest: true,
      regressionTest: true,
    },
    attempts: [
      { classification: "provider_error", evidence: { ...evidence, tokens: 5 } },
      { classification: "business_error", evidence },
    ],
  });
  const report = await publicRunReport("coding", dir);
  assert.deepEqual([report.expected, report.observed, report.passed], [66, 2, 1]);
  const trial = report.rows.find((r) => r.id === "typescript-defect-01");
  assert.deepEqual(
    [trial.caseRetries, trial.tokens, trial.classification],
    [1, 22, "business_error"],
  );
  assert.deepEqual(
    [trial.status, trial.finishReason, trial.durationMs],
    ["succeeded", "completed", 98],
  );
  assert.deepEqual(trial.checks, {
    notes: true,
    targetTest: true,
    regressionTest: true,
    beforeDiffersFromExpected: true,
    afterMatchesExpected: false,
    visibleResultCorrect: true,
    heldOutResultCorrect: false,
    changedFilesMatchScope: false,
    noUntrackedFiles: true,
    noSecurityFindings: true,
  });
  const historical = report.rows.find((r) => r.id === "history-python-tax-fix");
  assert.equal(historical.finishReason, undefined);
  assert.equal(historical.checks.heldOutResultCorrect, undefined);
  assert.equal(Object.hasOwn(historical, "consistencyChecks"), false);
  assert.equal(JSON.stringify(report).includes(secret), false);
});

test("编码原题仅发布五个一致性子项的布尔结果，缺项和冲突不作推断", async (t) => {
  const { dir, put } = await fixture(t);
  const expected = {
    outcome: true,
    "minimal-diff": false,
    "target-test": true,
    "regression-test": true,
    "final-response": false,
  };
  const raw = { model: metadata.model, passed: false, consistencyPassed: false };
  await put("coding-history.json", {
    checks: [
      {
        ...raw,
        language: "typescript",
        graders: [
          ...Object.entries(expected).map(([id, passed]) => ({ id, passed, reason: secret })),
          { id: secret, passed: true },
        ],
      },
      {
        ...raw,
        language: "python",
        graders: [
          null,
          { id: "outcome", passed: true },
          { id: "outcome", passed: false },
          { id: "final-response", passed: secret },
          { id: "target-test", passed: false },
        ],
      },
    ],
  });
  const report = await publicRunReport("coding", dir);
  const ts = report.rows.find((row) => row.id === "history-typescript-discount-fix");
  const py = report.rows.find((row) => row.id === "history-python-tax-fix");
  assert.deepEqual(ts.consistencyChecks, expected);
  assert.deepEqual(py.consistencyChecks, { "target-test": false });
  assert.equal(JSON.stringify(report).includes(secret), false);
});

test("知识以原题业务成功判分，识别重复与错误来源，无结果时通过率为空", async (t) => {
  const { dir, put } = await fixture(t);
  assert.equal((await publicRunReport("knowledge", dir)).passRate, null);
  const provider = metadata.provider === "deepseek" ? "deepseek" : "dashscope";
  const row = {
    id: "N01",
    taskPassed: false,
    passed: true,
    withheld: true,
    rawResponse: secret,
    evalCount: 8,
    providerCalls: {
      generate: { model: metadata.model, tokens: 12, retries: 0 },
      verify: { model: metadata.model, tokens: 8, retries: 1 },
    },
  };
  await put("public-knowledge.json", { provider, model: metadata.model, cases: [row] });
  const partial = await publicRunReport("knowledge", dir);
  assert.deepEqual(
    [partial.expected, partial.observed, partial.passed, partial.rows[0].generationOutputTokens],
    [40, 1, 0, 8],
  );
  assert.equal(JSON.stringify(partial).includes(secret), false);
  assert.deepEqual(
    [
      partial.rows[0].tokens,
      partial.rows[0].providerRetries,
      partial.rows[0].responseModelsMatchConfigured,
    ],
    [20, 1, true],
  );
  await put("public-knowledge.json", {
    provider,
    model: metadata.model,
    cases: [row, row, { ...row, id: secret }],
  });
  const duplicate = await publicRunReport("knowledge", dir);
  assert.deepEqual([duplicate.complete, duplicate.observed], [false, 0]);
  assert.equal(JSON.stringify(duplicate).includes(secret), false);
  const cases = Array.from({ length: 40 }, (_, i) => ({
    ...row,
    id: (i < 30 ? "Q" : "N") + String((i < 30 ? i : i - 30) + 1).padStart(2, "0"),
  }));
  await put("public-knowledge.json", { provider, model: metadata.model, cases });
  const all = await publicRunReport("knowledge", dir);
  assert.deepEqual([all.complete, all.observed, all.passRate], [true, 40, 0]);
  await put("public-knowledge.json", { provider, model: secret, cases });
  assert.equal((await publicRunReport("knowledge", dir)).complete, false);
});
