import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { codingTestEnvironment } from "../../../scripts/coding-eval-project.mjs";
import { codingCases } from "./business-generalization.mjs";
import {
  codingToolPolicy,
  evaluatePublicCodingCase,
  publicCodingPrompt,
  runOriginalCodingEvaluation,
  summarizePublicCodingHistory,
} from "./public-coding.mjs";
import { publicProvider, resolveCodingProvider, selectPublicProvider } from "./public-provider.mjs";

const attempt = { attempt: 1, passed: true, outcome: { status: "succeeded" } };
const receipt = {
  runsPerProfile: 1,
  provider: {
    id: publicProvider.id,
    model: publicProvider.model,
    ...(publicProvider.baseUrl && { baseUrl: publicProvider.baseUrl }),
  },
  profiles: { python: { attempts: [attempt] }, typescript: { attempts: [attempt] } },
};

test("评测默认使用官方模型目录及凭据，旧回执显式选择原渠道", () => {
  assert.deepEqual(selectPublicProvider(), {
    id: "deepseek",
    model: "deepseek-flash",
    apiKeyEnv: "DEEPSEEK_API_KEY",
  });
  assert.equal(selectPublicProvider("alibaba-model-studio").apiKeyEnv, "DASHSCOPE_API_KEY");
  assert.throws(() => selectPublicProvider("unknown"));
});

test("独立编码入口按渠道选择模型与凭据，自定义地址需显式绑定凭据", () => {
  const keys = { DEEPSEEK_API_KEY: "fixture", DASHSCOPE_API_KEY: "legacy" };
  assert.deepEqual(codingTestEnvironment({ ...keys, LOCAL_KEY: "local", PATH: "test-path" }), {
    PATH: "test-path",
    PYTHONUTF8: "1",
    PYTHONDONTWRITEBYTECODE: "1",
  });
  assert.deepEqual(resolveCodingProvider(keys, {}), selectPublicProvider());
  assert.throws(
    () => resolveCodingProvider({ DASHSCOPE_API_KEY: "legacy" }, {}),
    /DEEPSEEK_API_KEY/,
  );
  const previous = selectPublicProvider("alibaba-model-studio");
  assert.deepEqual(resolveCodingProvider(keys, { provider: previous.id }), previous);
  assert.deepEqual(
    resolveCodingProvider({ ...keys, COREMIND_GENERALIZATION_PROVIDER: previous.id }, {}),
    previous,
  );
  assert.throws(() => resolveCodingProvider(keys, { apiKeyEnv: previous.apiKeyEnv }), /不匹配/);
  const baseUrl = "http://127.0.0.1:8181/v1";
  assert.throws(
    () => resolveCodingProvider({ ...keys, COREMIND_EVAL_BASE_URL: baseUrl }, {}),
    /显式/,
  );
  const custom = { provider: "local", model: "fixture", apiKeyEnv: "LOCAL_KEY", baseUrl };
  assert.deepEqual(resolveCodingProvider({ LOCAL_KEY: "fixture" }, custom), {
    id: custom.provider,
    model: custom.model,
    apiKeyEnv: custom.apiKeyEnv,
    baseUrl,
  });
});

test("两种语言的 32 个案例仅披露第一组输入，保留独立运行的留出参数", () => {
  for (const language of ["typescript", "python"]) {
    for (const seed of [20261126, 20261128]) {
      const cases = codingCases(seed, language);
      assert.equal(cases.length, 32);
      for (const c of cases) {
        const [visible, heldOut] = c.input.arguments;
        const prompt = publicCodingPrompt(visible);
        assert.ok(prompt.includes(JSON.stringify(visible)));
        assert.ok(!prompt.includes(JSON.stringify(heldOut)));
      }
    }
  }
});

test("每次尝试留下完整判分，仅瞬时服务故障可触发一次重试", async () => {
  const c = codingCases(20261126, "python")[0];
  const fixtures = [
    ["provider_error", { status: "failed", reason: "provider_transient" }, { upstream: 429 }],
    ["tool_denied", { status: "paused", reason: "tool_approval_denied" }, { deniedTool: "bash" }],
    ["model_stopped", { status: "succeeded", reason: "completed" }, { editAttempted: false }],
    ["business_error", { status: "succeeded", reason: "completed" }, { editAttempted: true }],
    ["runtime_error", { status: "failed", reason: "test_setup_failed" }, {}],
  ];
  for (const [category, actual, evidence] of fixtures) {
    const initial = { passed: false, actual, evidence };
    const final = { passed: true, actual: { status: "succeeded" }, evidence: { tokens: 42 } };
    let calls = 0;
    const row = await evaluatePublicCodingCase(
      c,
      async () => (++calls === 1 ? initial : final),
      async () => {},
    );
    assert.deepEqual(row.attempts[0], { attempt: 1, classification: category, ...initial });
    assert.equal(row.passed, category === "provider_error");
    assert.equal(calls, category === "provider_error" ? 2 : 1);
    if (calls === 2)
      assert.deepEqual(row.attempts[1], { attempt: 2, classification: "passed", ...final });
  }
  for (const [status, count] of [
    [401, 1],
    [503, 2],
  ]) {
    const row = await evaluatePublicCodingCase(
      c,
      async () => ({
        passed: false,
        actual: { status: "failed", reason: "unclassified_error" },
        evidence: { upstream: status },
      }),
      async () => {},
    );
    assert.equal(row.attempts.length, count);
    assert.equal(row.passed, false);
    assert.ok(row.attempts.every((item) => item.classification === "provider_error"));
  }
});

test("模型可检查夹具测试和 Git，只能修改目标源码并执行指定测试命令", () => {
  const profile = { source: "src/price.ts", commands: ["node --test"] };
  const denied = [];
  const policy = codingToolPolicy(
    process.cwd(),
    profile,
    new Set(["src/price.ts", "tests/price.ts"]),
    denied,
  );
  const check = (tool, args) =>
    policy.extensions[0].handlers["before-tool"]({ payload: { tool, args } });
  assert.equal(check("read", { path: "tests/price.ts" }), undefined);
  assert.equal(check("git_diff", {}), undefined);
  assert.equal(check("edit", { path: "src/price.ts" }), undefined);
  assert.equal(check("bash", { command: "node --test" }), undefined);
  assert.ok(check("edit", { path: "tests/price.ts" }).deny);
  assert.ok(check("read", { path: "user-notes.txt" }).deny);
  assert.ok(check("bash", { command: "node --version" }).deny);
  assert.deepEqual(
    denied.map(({ tool, scope }) => [tool, scope]),
    [
      ["edit", "tests"],
      ["read", "other"],
      ["bash", "no-path"],
    ],
  );
});

test("历史回执需要同一公网模型、完整语言及每种一次执行", () => {
  assert.equal(summarizePublicCodingHistory(receipt).length, 2);
  for (const input of [
    { ...receipt, profiles: {} },
    { ...receipt, profiles: { python: receipt.profiles.python } },
    { ...receipt, profiles: { ...receipt.profiles, python: { attempts: [] } } },
    { ...receipt, provider: { ...receipt.provider, model: "other" } },
    { ...receipt, runsPerProfile: 2 },
  ])
    assert.throws(() => summarizePublicCodingHistory(input));
});

test("服务状态码取自明确的服务错误，业务理由中的数字不触发重试", () => {
  for (const [error, expected] of [
    [{ code: "tool_execution_failed", message: "测试夹具中的总价应为 429" }, undefined],
    [{ code: "rate_limit", message: "服务限流" }, 429],
    [{ code: "provider_unavailable", message: "503 Service Unavailable" }, 503],
    [{ code: "unclassified_error", message: "400 Invalid request" }, 400],
  ]) {
    const input = structuredClone(receipt);
    input.profiles.python.attempts[0].outcome = { status: "failed", error };
    assert.equal(
      summarizePublicCodingHistory(input).find((row) => row.language === "python").upstream,
      expected,
    );
  }
});

test("历史子进程早退不会重读旧回执，写出有效失败时仍保留失败", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "coremind-coding-receipt-"));
  const target = path.join(dir, "coding-history.attempt1.json");
  const exitOne = () => {
    throw Object.assign(new Error("测试子进程返回非零"), { code: 1 });
  };
  try {
    await writeFile(target, JSON.stringify(receipt), "utf8");
    await assert.rejects(runOriginalCodingEvaluation(dir, "all", exitOne), { code: "ENOENT" });
    assert.deepEqual(JSON.parse(await readFile(target, "utf8")), receipt);
    const failed = structuredClone(receipt);
    failed.profiles.python.attempts[0] = {
      attempt: 1,
      passed: false,
      outcome: { status: "failed" },
    };
    const rows = await runOriginalCodingEvaluation(dir, "all", async (_node, args) => {
      await writeFile(args.at(-1), JSON.stringify(failed), "utf8");
      exitOne();
    });
    assert.equal(rows.find((row) => row.language === "python").passed, false);
    assert.deepEqual(JSON.parse(await readFile(target, "utf8")), failed);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
