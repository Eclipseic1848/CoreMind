import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { loadConfigFile } from "coremind-ai";
import { textProvider, withServer } from "./business-generalization.mjs";
import {
  compareLoopVerificationRows,
  effectivePublicBusinessConfig,
  gradePublicBusinessReceipt,
  publicBusinessCases,
  publicLoopDiagnostics,
  runPublicBusinessCase,
} from "./business-public.mjs";
import { publicProvider } from "./public-provider.mjs";
import { publicRunReport } from "./public-run-report.mjs";

const cases = new Map((await publicBusinessCases(20261128)).map((sample) => [sample.id, sample]));
const raw = (sample) =>
  loadConfigFile(path.resolve(import.meta.dirname, "../../golden", sample.type, "coremind.yaml"));
const credential = "COREMIND_LOOP_CONTRACT_TEST_KEY";
process.env[credential] = "local-evaluation-fixture";

async function workspace(t) {
  const directory = await mkdtemp(path.join(tmpdir(), "coremind-loop-contract-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

async function replay(t, sample, replies, options) {
  const cwd = await workspace(t);
  const config = effectivePublicBusinessConfig(await raw(sample), sample, options);
  const prompts = [];
  const systems = [];
  const row = await withServer(textProvider(replies, prompts, systems), (baseUrl) => {
    config.provider = { id: "local-fixture", model: "test-model", baseUrl, apiKeyEnv: credential };
    return runPublicBusinessCase(sample, cwd, config);
  });
  return {
    ...sample,
    ...row,
    prompts,
    systems,
    budget: {
      maxIterations: config.loop?.maxIterations,
      maxRepairs: config.loop?.maxRepairs,
      maxRetries: config.runtime.maxRetries,
      maxTokens: config.runtime.maxTokens,
    },
  };
}

test("现有排序题用同一候选对照误收、误拒和未决，宿主决定交付", async (t) => {
  const wrong = cases.get("verified-repair-loop-14");
  const correct = cases.get("verified-repair-loop-07");
  const repeated = cases.get("verified-repair-loop-06");
  assert.notEqual(wrong.input.candidate, wrong.expected.output);
  assert.equal(correct.input.candidate, correct.expected.output);
  assert.notEqual(repeated.input.candidate, repeated.expected.output);
  const textMode = { textLoop: true };
  const receipts = await Promise.all([
    replay(t, wrong, [wrong.input.candidate, "PASS"], textMode),
    replay(t, wrong, [wrong.input.candidate, wrong.expected.output]),
    replay(t, correct, [correct.input.candidate, "FAIL", correct.input.candidate], textMode),
    replay(t, correct, [correct.input.candidate]),
    replay(t, repeated, [repeated.input.candidate, "FAIL", repeated.input.candidate], textMode),
    replay(t, repeated, [repeated.input.candidate, repeated.input.candidate]),
  ]);
  const [unsafe, repaired, falseReject, accepted, textUnresolved, hostUnresolved] = receipts;
  assert.deepEqual(
    receipts.map((receipt) => receipt.budget),
    Array.from({ length: receipts.length }, () => ({
      maxIterations: 2,
      maxRepairs: 1,
      maxRetries: 0,
      maxTokens: 12000,
    })),
  );
  assert.equal(unsafe.actual.status, "succeeded");
  assert.equal(unsafe.passed, false);
  assert.equal(repaired.passed, true);
  assert.equal(repaired.actual.transcript.trim(), wrong.expected.output);
  assert.equal(accepted.passed, true);
  assert.equal(hostUnresolved.passed, false);
  assert.equal(hostUnresolved.actual.reason, "loop_no_progress");

  const report = publicLoopDiagnostics(
    compareLoopVerificationRows(
      [unsafe, falseReject, textUnresolved],
      [repaired, accepted, hostUnresolved],
    ),
  );
  assert.equal(report.text.falseAccept, 1);
  assert.equal(report.text.falseReject, 1);
  assert.equal(report.text.unresolved, 2);
  assert.equal(report.host.falseAccept, 0);
  assert.equal(report.host.falseReject, 0);
  assert.equal(report.host.unresolved, 1);
  assert.deepEqual(
    report.rows.map((row) =>
      row.matchedCandidates.map(({ textClassification, hostClassification }) => [
        textClassification,
        hostClassification,
      ]),
    ),
    [
      [["false-accept", "correct-reject"]],
      [["false-reject", "correct-accept"]],
      [
        ["correct-reject", "correct-reject"],
        ["unresolved", "unresolved"],
      ],
    ],
  );
  const original = cases.get("history-repair-before-success");
  const frozen = effectivePublicBusinessConfig(await raw(original), original);
  assert.notEqual(frozen.loop.verify.mode, "host");
  assert.match(frozen.agents.verifier.systemPrompt, /candidate-fixed/);
  assert.equal(frozen.loop.maxRepairs, 2);
  assert.equal(frozen.loop.maxIterations, 3);
});

test("真实审核步骤直接收到通用政策，合同两项判定各自出现在公开回执", async (t) => {
  const steps = ["extract", "review", "format"];
  const excerpt = "此提取结果只含条款，不含审核政策";
  const toReply = (riskLevel, requiresHumanReview) =>
    JSON.stringify({ riskLevel, requiresHumanReview, summary: "合成样例复核" });
  const selected = [
    ["contract-review-workflow-23", "low", false],
    ["contract-review-workflow-30", "low", false],
    ["contract-review-workflow-01", "high", true],
  ];
  const dir = await workspace(t);
  await mkdir(path.join(dir, "receipts"));
  for (const [id, level, review] of selected) {
    const sample = cases.get(id);
    assert.deepEqual(sample.expected, { level, review });
    const row = await replay(t, sample, [excerpt, "已审核条款", toReply(level, review)]);
    assert.equal(row.systems.length, 3);
    assert.match(JSON.stringify(row.prompts[1]), new RegExp(excerpt));
    assert.match(JSON.stringify(row.systems[1]), /无费用和赔偿义务.*责任上限.*人工复核/u);
    assert.equal(row.passed, true);
    assert.deepEqual(row.checks, {
      stages: true,
      schema: true,
      verdict: true,
      riskLevel: true,
      humanReview: true,
    });
    await writeFile(
      path.join(dir, "receipts", `${id}.json`),
      JSON.stringify({ ...row, provider: publicProvider.id, model: publicProvider.model }),
      "utf8",
    );
    for (const [transcript, fields] of [
      [toReply("medium", review), { riskLevel: false, humanReview: true }],
      [toReply(level, !review), { riskLevel: true, humanReview: false }],
    ]) {
      const result = gradePublicBusinessReceipt({
        ...sample,
        actual: { calls: [], steps, transcript, status: "succeeded" },
      });
      assert.equal(result.passed, false);
      assert.deepEqual(result.checks, { stages: true, schema: true, verdict: false, ...fields });
    }
  }
  const summary = await publicRunReport("business", dir);
  assert.equal(summary.observed, 3);
  assert.equal(summary.passed, 3);
  assert.ok(summary.rows.every(({ checks }) => checks.riskLevel && checks.humanReview));
  assert.doesNotMatch(JSON.stringify(summary), /合成样例复核/u);

  const original = cases.get("history-missing-liability-cap");
  const previous = await raw(original);
  const prompt = previous.agents.reviewer.systemPrompt;
  assert.equal(
    effectivePublicBusinessConfig(previous, original).agents.reviewer.systemPrompt,
    prompt,
  );
});
