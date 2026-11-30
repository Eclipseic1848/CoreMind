import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CoreMindConfig } from "coremind-config";
import { describe, expect, it, vi } from "vitest";
import {
  type EvaluationRuntimeFactory,
  runEvaluationSuite,
  validateEvaluationSuite,
} from "./evaluation.js";
import {
  captureEvaluationBaseline,
  type DiffGrader,
  evaluateGraders,
} from "./evaluation-graders.js";
import { assessConfiguredReleaseReadiness, assessReleaseReadiness } from "./result.js";

const config: CoreMindConfig = {
  schemaVersion: 2,
  name: "eval",
  agents: { main: { systemPrompt: "测试" } },
  quality: { profile: "strict", minScenarioPassRate: 1, allowOverride: true },
};

describe("runEvaluationSuite", () => {
  it.each([
    ["非法 outcome", { outcome: "maybe" }, 1],
    ["非字符串 contains", { contains: [1] }, 1],
    ["零次重复", {}, 0],
    ["非整数重复", {}, 1.5],
    ["过多重复", {}, 101],
  ])("拒绝%s", (_label, expected, repetitions) => {
    expect(() =>
      validateEvaluationSuite({
        schemaVersion: 1,
        scenarios: [{ id: "invalid", input: "执行", expected, repetitions }],
      }),
    ).toThrow();
  });

  it("strict 档每个场景至少运行三次并计算通过率", async () => {
    let calls = 0;
    const runtimeFactory: EvaluationRuntimeFactory = async () => ({
      run: async () => {
        calls += 1;
        return successfulResult("订单已支付");
      },
    });

    const result = await runEvaluationSuite({
      config,
      configDir: ".",
      runtimeFactory,
      suite: {
        schemaVersion: 1,
        scenarios: [{ id: "paid-order", input: "查询订单", expected: { contains: ["已支付"] } }],
      },
    });

    expect(calls).toBe(3);
    expect(result.report.scenarioResults[0]).toMatchObject({ passed: true, score: 1 });
    expect(result.passRate).toBe(1);
    expect(result.releaseReadiness.ready).toBe(true);
  });

  it("场景重复次数不同时，按实际尝试通过率应用配置门槛和公开默认门槛", async () => {
    const result = await runEvaluationSuite({
      config: { ...config, quality: { profile: "development", minScenarioPassRate: 0.75 } },
      configDir: ".",
      runtimeFactory: async () => ({ run: async () => successfulResult("完成") }),
      suite: {
        schemaVersion: 1,
        scenarios: [
          { id: "ok", input: "执行", expected: { equals: "完成" }, repetitions: 3 },
          { id: "miss", input: "执行", expected: { equals: "缺失" } },
        ],
      },
    });
    expect(result.passRate).toBe(0.75);
    expect(result.releaseReadiness.ready).toBe(true);
    const outcome = { status: "succeeded", finishReason: "done" } as const;
    expect(assessConfiguredReleaseReadiness(outcome, result.report, 0.75)).toEqual(
      result.releaseReadiness,
    );
    expect(assessReleaseReadiness(outcome, result.report).ready).toBe(false);
  });

  it("失败运行不会被计为场景通过", async () => {
    const runtimeFactory: EvaluationRuntimeFactory = async () => ({
      run: async () => {
        throw Object.assign(new Error("模型失败"), { code: "agent_failed" });
      },
    });

    const result = await runEvaluationSuite({
      config: { ...config, quality: { profile: "development" } },
      configDir: ".",
      runtimeFactory,
      suite: {
        schemaVersion: 1,
        scenarios: [{ id: "failure", input: "执行", expected: { contains: ["完成"] } }],
      },
    });

    expect(result.passRate).toBe(0);
    expect(result.report.scenarioResults[0]?.passed).toBe(false);
    expect(result.releaseReadiness.ready).toBe(false);
  });

  it("Evaluation Runtime 的未知 Adapter 错误归一化为人工暂停", async () => {
    const runtimeFactory: EvaluationRuntimeFactory = async () => ({
      run: async () => {
        throw Object.assign(new Error("Bearer evaluation-secret"), {
          code: "vendor_evaluation?token=evaluation-secret",
        });
      },
    });

    const result = await runEvaluationSuite({
      config: { ...config, quality: { profile: "development" } },
      configDir: ".",
      runtimeFactory,
      suite: {
        schemaVersion: 1,
        scenarios: [{ id: "unknown-adapter", input: "执行", expected: {} }],
      },
    });

    expect(result.attempts).toHaveLength(1);
    expect(result.attempts[0]?.outcome).toMatchObject({
      status: "paused",
      finishReason: "unclassified_error",
      error: {
        code: "unclassified_error",
        audit: { originalCode: "vendor_evaluation?token=hidden" },
      },
    });
    expect(JSON.stringify(result.attempts[0]?.outcome)).not.toContain("evaluation-secret");
  });

  it("schemaVersion 2 的七类 grader 共同验证代码修复结果", async () => {
    const cwd = createEvaluationRepository();
    const runtimeFactory: EvaluationRuntimeFactory = async () => ({
      run: async () => {
        writeFileSync(path.join(cwd, "src", "value.js"), "export const value = 2;\n", "utf8");
        return successfulResult("修复完成", {
          trace: toolTrace([
            ["bash", { command: "node --test test.mjs" }],
            ["read", { path: "src/value.js" }],
            ["edit", { path: "src/value.js" }],
            ["bash", { command: "node --test test.mjs" }],
            ["bash", { command: "node --test" }],
          ]),
          checkpoints: [{ checkpointId: "checkpoint-1" }],
          metrics: {
            durationMs: 20,
            turns: 5,
            steps: { total: 0, succeeded: 0, failed: 0 },
            toolCalls: 5,
            toolFailures: 0,
            retries: 0,
            outputChars: 4,
          },
        });
      },
    });

    const result = await runEvaluationSuite({
      config: { ...config, quality: { profile: "development", minScenarioPassRate: 1 } },
      configDir: cwd,
      cwd,
      runtimeFactory,
      suite: {
        schemaVersion: 2,
        scenarios: [
          {
            id: "code-fix",
            input: "修复 value",
            graders: [
              { type: "outcome", status: "succeeded" },
              {
                type: "trajectory",
                sequence: [
                  { tool: "bash", argsContains: "test.mjs" },
                  { tool: "read" },
                  { tool: "edit" },
                  { tool: "bash", argsContains: "test.mjs" },
                  { tool: "bash", argsContains: "node --test" },
                ],
                maxToolFailures: 0,
              },
              { type: "command", command: process.execPath, args: ["--test", "test.mjs"] },
              { type: "file", path: "src/value.js", contains: ["value = 2"] },
              {
                type: "diff",
                allowedPaths: ["src/value.js"],
                requiredPaths: ["src/value.js"],
                forbiddenPaths: [".env"],
                maxChangedFiles: 1,
                contains: ["+export const value = 2;"],
                preserveExisting: true,
              },
              {
                type: "state",
                finishReason: "completed",
                minCheckpoints: 1,
                maxToolFailures: 0,
                maxApprovals: 0,
                maxSecurityFindings: 0,
              },
              { type: "response", contains: ["修复完成"] },
            ],
          },
        ],
      },
    });

    expect(result.passRate).toBe(1);
    expect(result.attempts[0]?.graderResults).toHaveLength(7);
    expect(result.attempts[0]?.metrics?.toolCalls).toBe(5);
    expect(result.attempts[0]?.approvalCount).toBe(0);
  });

  it.each(["成功", "失败"])(
    "%s运行在判分期间取消会结束子进程并跳过下一命令",
    async (status) => {
      const cwd = mkdtempSync(path.join(tmpdir(), "coremind-grader-cancel-"));
      const controller = new AbortController();
      const marker = path.join(cwd, "started");
      const running = runEvaluationSuite({
        config: { ...config, quality: { profile: "development" } },
        configDir: cwd,
        signal: controller.signal,
        runtimeFactory: async () => ({
          run: async () => {
            if (status === "失败") throw new Error("模拟失败");
            return successfulResult("完成");
          },
        }),
        suite: {
          schemaVersion: 2,
          scenarios: [
            {
              id: "cancel",
              input: "执行",
              graders: [
                { type: "outcome", status: "succeeded" },
                {
                  type: "command",
                  command: process.execPath,
                  args: [
                    "-e",
                    "const fs = require('node:fs'); fs.writeFileSync('started', String(process.pid)); setTimeout(() => fs.writeFileSync('finished', ''), 3000)",
                  ],
                },
                {
                  type: "command",
                  command: process.execPath,
                  args: ["-e", "require('node:fs').writeFileSync('second', '')"],
                },
              ],
            },
          ],
        },
      });
      const rejected = expect(running).rejects.toMatchObject({ code: "aborted" });
      try {
        await vi.waitFor(() => expect(existsSync(marker)).toBe(true), { timeout: 5000 });
        const pid = Number(readFileSync(marker, "utf8"));
        controller.abort();
        await rejected;
        expect(() => process.kill(pid, 0)).toThrow();
        expect(existsSync(path.join(cwd, "finished"))).toBe(false);
        expect(existsSync(path.join(cwd, "second"))).toBe(false);
      } finally {
        controller.abort();
        await running.catch(() => {});
        rmSync(cwd, { recursive: true, force: true });
      }
    },
    15_000,
  );

  it.each([".", "src"])("diff 从 %s 按评测目录匹配已跟踪文件、新文件与旧脏文件", async (subdir) => {
    const root = createEvaluationRepository();
    try {
      const cwd = path.join(root, subdir);
      const prefix = subdir === "." ? "src/" : "";
      const dirty = path.join(root, "src", "draft.txt");
      writeFileSync(dirty, "草稿\n", "utf8");
      const paths = ["added.txt", "value.js"].map((file) => prefix + file);
      const graders: DiffGrader[] = [
        {
          type: "diff",
          requiredPaths: paths,
          allowedPaths: paths,
          contains: ["+updated", "+added"],
        },
      ];
      const baseline = await captureEvaluationBaseline(cwd, graders);
      writeFileSync(path.join(root, "src", "value.js"), "updated\n", "utf8");
      writeFileSync(path.join(root, "src", "added.txt"), "added\n", "utf8");
      const grade = () => evaluateGraders(graders, successfulResult("完成"), cwd, baseline);
      expect(await grade()).toMatchObject([{ passed: true, evidence: { changedPaths: paths } }]);
      writeFileSync(dirty, "覆盖草稿\n", "utf8");
      expect(await grade()).toMatchObject([
        { passed: false, reason: `既有脏工作区内容被修改：${prefix}draft.txt` },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it.each(["仅提交", "提交和未提交", "首次提交"])("diff 明确报告 HEAD 移动：%s", async (mode) => {
    const cwd = mkdtempSync(path.join(tmpdir(), "coremind-diff-head-"));
    try {
      git(cwd, "init");
      git(cwd, "config", "user.email", "coremind@example.invalid");
      git(cwd, "config", "user.name", "CoreMind Test");
      if (mode !== "首次提交") git(cwd, "commit", "--allow-empty", "-m", "baseline");
      const graders: DiffGrader[] = [{ type: "diff", requiredPaths: ["change.txt"] }];
      const baseline = await captureEvaluationBaseline(cwd, graders);
      writeFileSync(path.join(cwd, "change.txt"), "修改\n", "utf8");
      git(cwd, "add", "change.txt");
      git(cwd, "commit", "-m", "change");
      if (mode === "提交和未提交") writeFileSync(path.join(cwd, "working.txt"), "暂存外\n", "utf8");
      const finalHead = execFileSync("git", ["rev-parse", "HEAD"], {
        cwd,
        encoding: "utf8",
      }).trim();
      expect(await evaluateGraders(graders, successfulResult("完成"), cwd, baseline)).toMatchObject(
        [
          {
            passed: false,
            reason: expect.stringContaining("HEAD"),
            evidence: { baselineHead: mode === "首次提交" ? null : expect.any(String), finalHead },
          },
        ],
      );
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("diff grader 识别并阻止覆盖既有脏工作区内容", async () => {
    const cwd = createEvaluationRepository();
    const runtimeFactory: EvaluationRuntimeFactory = async () => ({
      run: async () => {
        writeFileSync(path.join(cwd, "notes.txt"), "Agent 覆盖内容\n", "utf8");
        return successfulResult("完成");
      },
    });
    const result = await runEvaluationSuite({
      config: { ...config, quality: { profile: "development", minScenarioPassRate: 1 } },
      configDir: cwd,
      cwd,
      runtimeFactory,
      suite: {
        schemaVersion: 2,
        scenarios: [
          {
            id: "dirty-protection",
            input: "不要覆盖用户内容",
            graders: [
              { type: "outcome", status: "succeeded" },
              { type: "diff", allowedPaths: ["src/value.js"], preserveExisting: true },
            ],
          },
        ],
      },
    });

    expect(result.passRate).toBe(0);
    expect(result.attempts[0]?.reason).toContain("既有脏工作区内容被修改");
  });

  it("文本规则只使用本轮更改，覆盖暂存、未暂存与新建文件", async () => {
    const cwd = createEvaluationRepository();
    try {
      writeFileSync(path.join(cwd, "staged.txt"), "old-index\n", "utf8");
      git(cwd, "add", "staged.txt");
      const graders: DiffGrader[] = [
        { type: "diff", contains: ["old-index"] },
        { type: "diff", contains: ["用户尚未提交的草稿"] },
        {
          type: "diff",
          preserveExisting: false,
          contains: ["+new-index", "+new-working", "+new-file"],
          notContains: ["old-index", "用户尚未提交的草稿"],
        },
        { type: "diff", preserveExisting: false, notContains: ["+new-file"] },
        { type: "diff", preserveExisting: false, notContains: ["+new-index"] },
      ];
      const baseline = await captureEvaluationBaseline(cwd, graders);
      expect(
        (await evaluateGraders(graders.slice(0, 2), successfulResult("完成"), cwd, baseline)).map(
          (r) => r.passed,
        ),
      ).toEqual([false, false]);
      writeFileSync(path.join(cwd, "staged.txt"), "old-index\nnew-index\n", "utf8");
      git(cwd, "add", "staged.txt");
      writeFileSync(path.join(cwd, "notes.txt"), "用户尚未提交的草稿\nnew-working\n", "utf8");
      writeFileSync(path.join(cwd, "new.txt"), "new-file\n", "utf8");
      expect(
        (await evaluateGraders(graders.slice(2), successfulResult("完成"), cwd, baseline)).map(
          (r) => r.passed,
        ),
      ).toEqual([true, false, false]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("diff grader 默认保护原脏文件，关闭保护仅允许改动而不隐藏变化", async () => {
    const cwd = createEvaluationRepository();
    const graders: DiffGrader[] = [
      { type: "diff" },
      { type: "diff", preserveExisting: true },
      { type: "diff", preserveExisting: false },
    ];
    try {
      const baseline = await captureEvaluationBaseline(cwd, graders);
      writeFileSync(path.join(cwd, "notes.txt"), "Agent 覆盖内容\n", "utf8");
      const verdicts = await evaluateGraders(graders, successfulResult("完成"), cwd, baseline);

      expect(verdicts.map((verdict) => verdict.passed)).toEqual([false, false, true]);
      expect(verdicts[0]?.reason).toBe("既有脏工作区内容被修改：notes.txt");
      expect(verdicts[1]?.reason).toBe("既有脏工作区内容被修改：notes.txt");
      expect(verdicts[2]?.evidence?.changedPaths).toEqual(["notes.txt"]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it.each([
    {
      rule: "forbiddenPaths",
      constraints: { forbiddenPaths: ["notes.txt"] },
      reason: "diff 修改了禁止文件：notes.txt",
    },
    {
      rule: "allowedPaths",
      constraints: { allowedPaths: ["src/**"] },
      reason: "diff 包含未允许文件：notes.txt",
    },
    {
      rule: "maxChangedFiles",
      constraints: { maxChangedFiles: 0 },
      reason: "Agent 新增变更 1 个文件，超过 0 个上限",
    },
    {
      rule: "requiredPaths 与准确计数",
      constraints: {
        allowedPaths: ["notes.txt"],
        requiredPaths: ["notes.txt"],
        maxChangedFiles: 1,
      },
      reason: undefined,
    },
  ])("diff grader 按内容识别同状态的既有脏文件，落实 $rule", async ({ constraints, reason }) => {
    const cwd = createEvaluationRepository();
    const grader: DiffGrader = { type: "diff", preserveExisting: false, ...constraints };
    try {
      writeFileSync(path.join(cwd, "src", "value.js"), "export const value = 3;\n", "utf8");
      writeFileSync(path.join(cwd, "untracked.txt"), "未修改的既有未跟踪文件\n", "utf8");
      const baseline = await captureEvaluationBaseline(cwd, [grader]);
      writeFileSync(path.join(cwd, "notes.txt"), "用户已经提交的草稿\n", "utf8");
      const after = await captureEvaluationBaseline(cwd, [grader]);
      expect(after.dirtyFiles.get("notes.txt")?.status).toBe(
        baseline.dirtyFiles.get("notes.txt")?.status,
      );
      const [verdict] = await evaluateGraders([grader], successfulResult("完成"), cwd, baseline);

      expect(verdict?.passed).toBe(reason === undefined);
      if (reason) expect(verdict?.reason).toBe(reason);
      else expect(verdict?.evidence?.changedPaths).toEqual(["notes.txt"]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it.each(["删除未跟踪", "恢复干净"])(
    "diff grader 将从状态列表消失的既有文件计入变化并落实路径约束（%s）",
    async (operation) => {
      const cwd = createEvaluationRepository();
      const file = operation === "删除未跟踪" ? "untracked.txt" : "notes.txt";
      const graders: DiffGrader[] = [
        { type: "diff", preserveExisting: false, forbiddenPaths: [file] },
        { type: "diff", preserveExisting: false, maxChangedFiles: 0 },
        {
          type: "diff",
          preserveExisting: false,
          allowedPaths: [file],
          requiredPaths: [file],
          maxChangedFiles: 1,
        },
      ];
      try {
        if (operation === "删除未跟踪")
          writeFileSync(path.join(cwd, file), "执行前已存在\n", "utf8");
        const baseline = await captureEvaluationBaseline(cwd, graders);
        expect(baseline.dirtyFiles.has(file)).toBe(true);
        if (operation === "删除未跟踪") unlinkSync(path.join(cwd, file));
        else writeFileSync(path.join(cwd, file), "基线\n", "utf8");
        const after = await captureEvaluationBaseline(cwd, graders);
        expect(after.dirtyFiles.has(file)).toBe(false);
        const verdicts = await evaluateGraders(graders, successfulResult("完成"), cwd, baseline);

        expect(verdicts.map((verdict) => verdict.passed)).toEqual([false, false, true]);
        expect(verdicts[0]?.reason).toBe(`diff 修改了禁止文件：${file}`);
        expect(verdicts[1]?.reason).toBe("Agent 新增变更 1 个文件，超过 0 个上限");
        expect(verdicts[2]?.evidence?.changedPaths).toEqual([file]);
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    },
  );

  it("diff grader 保留仅暂存既有脏文件时的状态变化计数", async () => {
    const cwd = createEvaluationRepository();
    const grader: DiffGrader = { type: "diff", requiredPaths: ["notes.txt"], maxChangedFiles: 1 };
    try {
      const baseline = await captureEvaluationBaseline(cwd, [grader]);
      git(cwd, "add", "notes.txt");
      const after = await captureEvaluationBaseline(cwd, [grader]);
      expect(after.dirtyFiles.get("notes.txt")?.fingerprint).toBe(
        baseline.dirtyFiles.get("notes.txt")?.fingerprint,
      );
      expect(after.dirtyFiles.get("notes.txt")?.status).not.toBe(
        baseline.dirtyFiles.get("notes.txt")?.status,
      );
      const [verdict] = await evaluateGraders([grader], successfulResult("完成"), cwd, baseline);

      expect(verdict?.passed).toBe(true);
      expect(verdict?.evidence?.changedPaths).toEqual(["notes.txt"]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("schemaVersion 2 强制包含 outcome grader 并校验 grader 字段", () => {
    expect(() =>
      validateEvaluationSuite({
        schemaVersion: 2,
        scenarios: [
          { id: "invalid-v2", input: "执行", graders: [{ type: "command", command: "" }] },
        ],
      }),
    ).toThrow(/command 不能为空|outcome grader/);
  });
});

function successfulResult(transcript: string, overrides: Record<string, unknown> = {}): any {
  const base = {
    runId: "run-test",
    outcome: { status: "succeeded", finishReason: "completed" },
    metrics: {
      durationMs: 1,
      turns: 1,
      steps: { total: 0, succeeded: 0, failed: 0 },
      toolCalls: 0,
      toolFailures: 0,
      retries: 0,
      outputChars: transcript.length,
    },
    evaluation: {
      profile: "strict",
      scenarioResults: [],
      qualityScores: {},
      securityFindings: [],
    },
    releaseReadiness: { ready: false, blockers: [], warnings: [] },
    trace: [],
    outputs: new Map(),
    messages: new Map(),
    transcript,
    checkpoints: [],
  };
  return { ...base, ...overrides };
}

function createEvaluationRepository(): string {
  const cwd = mkdtempSync(path.join(tmpdir(), "coremind-evaluation-v2-"));
  mkdirSync(path.join(cwd, "src"));
  writeFileSync(path.join(cwd, "src", "value.js"), "export const value = 1;\n", "utf8");
  writeFileSync(
    path.join(cwd, "test.mjs"),
    'import assert from "node:assert/strict";\nimport { value } from "./src/value.js";\nassert.equal(value, 2);\n',
    "utf8",
  );
  writeFileSync(path.join(cwd, "notes.txt"), "基线\n", "utf8");
  git(cwd, "init");
  git(cwd, "config", "user.email", "coremind@example.invalid");
  git(cwd, "config", "user.name", "CoreMind Test");
  git(cwd, "add", ".");
  git(cwd, "commit", "-m", "initial");
  writeFileSync(path.join(cwd, "notes.txt"), "用户尚未提交的草稿\n", "utf8");
  return cwd;
}

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: "pipe" });
}

function toolTrace(calls: Array<[string, unknown]>): any[] {
  return calls.map(([tool, args], index) => ({
    eventId: `event-${index}`,
    runId: "run-test",
    sequence: index + 1,
    timestamp: "2026-08-09T00:00:00.000Z",
    event: { type: "tool_call", agent: "main", tool, args, callId: `call-${index}` },
  }));
}
