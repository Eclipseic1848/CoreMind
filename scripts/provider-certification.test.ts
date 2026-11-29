import { createHash } from "node:crypto";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  RunBudgetController,
  resolveRuntimeLimits,
} from "../packages/coremind-runtime/src/budget.js";
import { DEEPSEEK_BILLING_CONTROL } from "./deepseek-certification-budget.mjs";
import {
  assertCertificationAuthentication,
  assertCertificationSucceeded,
  certificationChildBudget,
  certificationEvidenceFilename,
  checkCertificationChildRun,
  classifyCertificationApprovalRejection,
  createCertificationEvidence,
  createCertificationFailure,
  inspectCandidateManifest,
  recordCertificationFailure,
  upsertCertificationRecord,
  validateCertificationApproval,
  verifyCandidateArtifact,
} from "./provider-certification.mjs";

describe("真实父子认证链的离线反例", () => {
  it.each([
    [
      { agent: "parent", tool: "delegate", args: { target: "worker", task: "TASK " } },
      "delegate_task_mismatch",
    ],
    [
      { agent: "parent", tool: "delegate", args: { target: "other", task: "TASK" } },
      "delegate_target_mismatch",
    ],
    [
      { agent: "worker", tool: "write", args: { path: "other", content: "MARKER" } },
      "write_path_mismatch",
    ],
    [
      { agent: "worker", tool: "write", args: { path: "marker.txt", content: "MARKER\n" } },
      "write_content_mismatch",
    ],
    [{ agent: "parent", tool: "write", args: {} }, "unexpected_agent_or_tool"],
    [
      {
        agent: "PRIVATE-CANARY-SECRET",
        tool: "PRIVATE-CANARY-SECRET",
        args: { secret: "PRIVATE-CANARY-SECRET" },
      },
      "unexpected_agent_or_tool",
    ],
    [
      { agent: "parent", tool: "delegate", args: { target: "worker", task: "TASK" } },
      "unclassified_rejection",
    ],
    [
      { agent: "worker", tool: "write", args: { path: "marker.txt", content: "MARKER" } },
      "unclassified_rejection",
    ],
  ])("拒绝分类只返回固定枚举：%s", (request, reason) => {
    const result = classifyCertificationApprovalRejection(request, {
      task: "TASK",
      markerPath: "marker.txt",
      marker: "MARKER",
    });
    expect(result).toBe(reason);
    expect(result).not.toContain("PRIVATE-CANARY-SECRET");
  });

  it("完整链和真实文件副作用才可通过", async () => {
    await withChildFixture(async (context) => {
      await expect(checkCertificationChildRun(context)).resolves.toMatchObject({
        passed: true,
        parentProviderCalls: 1,
        childProviderCalls: 1,
        childToolCompleted: true,
        structuredResultSha256: createHash("sha256")
          .update(JSON.stringify(context.result.childRuns.nodes[0].result))
          .digest("hex"),
      });
    });
  });

  it("文件缺失仍报告认证链失败，不被 ENOENT 遮蔽", async () => {
    await withChildFixture(async (context) => {
      await rm(context.markerFile);
      await expect(checkCertificationChildRun(context)).rejects.toThrow(
        "真实父子 Agent 产品链不完整",
      );
      const snapshot = failureFixture(context);
      snapshot.events.push(
        { type: "provider_request" },
        {
          type: "turn_end",
          inputTokens: 8,
          outputTokens: 2,
          costUsd: 0.02,
        },
      );
      expect(createCertificationFailure(snapshot)).toMatchObject({
        status: "failed",
        child: { markerStatus: "missing", delegationToolCalled: true, childToolCompleted: true },
        usage: { completeness: "partial", costUsdObserved: 0.02, inputTokensObserved: 8 },
      });
    });
  });

  it.each(["delegate", "write"])("%s 的错误回执不能被认作工具完成", async (tool) => {
    await withChildFixture(async (context) => {
      for (const event of context.events) {
        if (event.type === "tool_result" && event.tool === tool) event.isError = true;
      }
      await expect(checkCertificationChildRun(context)).rejects.toThrow(
        "真实父子 Agent 产品链不完整",
      );
    });
  });

  it.each(["delegate", "write"])("未调用 %s 时，即使文件存在也必须失败", async (tool) => {
    await withChildFixture(async (context) => {
      context.events = context.events.filter((event) => event.tool !== tool);
      await expect(checkCertificationChildRun(context)).rejects.toThrow(
        "真实父子 Agent 产品链不完整",
      );
    });
  });

  it("审批拒绝和工具错误分别留证，文件存在仍不能掩盖失败", async () => {
    await withChildFixture(async (context) => {
      context.approvalsAllowed = 1;
      context.approvalsDenied = 1;
      for (const event of context.events) {
        if (event.type === "tool_result" && event.tool === "write") event.isError = true;
      }
      await expect(checkCertificationChildRun(context)).rejects.toThrow(
        "真实父子 Agent 产品链不完整",
      );
      expect(createCertificationFailure(failureFixture(context)).child).toMatchObject({
        approvalsAllowed: 1,
        approvalsDenied: 1,
        toolErrors: 1,
        childToolCompleted: false,
      });
    });
  });

  it("审批拒绝保留固定分类，未知分类不进入失败摘要", () => {
    const context = childFixture();
    Object.assign(context, { lastApprovalRejection: "delegate_task_mismatch" });
    expect(createCertificationFailure(failureFixture(context)).child).toMatchObject({
      lastApprovalRejection: "delegate_task_mismatch",
    });
    Object.assign(context, { lastApprovalRejection: "PRIVATE-CANARY-SECRET" });
    const evidence = createCertificationFailure(failureFixture(context));
    expect(evidence.child.lastApprovalRejection).toBe("unknown");
    expect(JSON.stringify(evidence)).not.toContain("PRIVATE-CANARY-SECRET");
  });

  it.each([
    "未 join",
    "Child 失败",
    "仍有后代",
    "未静止",
    "无结构化结果",
    "多个 Child",
    "marker 不符",
  ])("%s 仍受原门槛拦截", async (scenario) => {
    await withChildFixture(async (context) => {
      const node = context.result.childRuns.nodes[0];
      if (scenario === "未 join") node.status = "running";
      if (scenario === "Child 失败") node.outcome.status = "failed";
      if (scenario === "仍有后代") context.result.childRuns.activeDescendants = 1;
      if (scenario === "未静止") context.result.childRuns.quiescent = false;
      if (scenario === "无结构化结果") Object.assign(node, { result: undefined });
      if (scenario === "多个 Child") context.result.childRuns.nodes.push(node);
      if (scenario === "marker 不符") await writeFile(context.markerFile, "wrong", "utf8");
      await expect(checkCertificationChildRun(context)).rejects.toThrow(
        "真实父子 Agent 产品链不完整",
      );
    });
  });

  it("其他文件读取错误保留原 I/O 错误并记为不可用", async () => {
    await withChildFixture(async (context) => {
      context.markerFile = path.dirname(context.markerFile);
      await expect(checkCertificationChildRun(context)).rejects.toMatchObject({ code: "EISDIR" });
      expect(createCertificationFailure(failureFixture(context)).child.markerStatus).toBe(
        "unavailable",
      );
    });
  });
});

describe("失败认证的有界独立证据", () => {
  it.each(["child-cancel", "multi-turn", "abort", "long-context", "auth-error", "evidence"])(
    "%s 失败不得沿用先前成功 Child 的现场",
    (stage) => {
      const snapshot = failureFixture(childFixture());
      snapshot.stage = stage;
      expect(createCertificationFailure(snapshot)).toMatchObject({ stage, child: null });
    },
  );

  it("只保留白名单元数据和固定事实，不含 canary 正文、参数、异常、路径或密钥", () => {
    const canary = "PRIVATE-CANARY-SECRET";
    const child = childFixture(canary);
    Object.assign(child.result, { transcript: canary, error: canary });
    Object.assign(child.result.childRuns.nodes[0], {
      agentName: canary,
      result: { secret: canary },
    });
    Object.assign(child.events[0], { prompt: canary, args: { path: canary }, error: canary });
    child.result.outcome.status = canary;
    child.markerStatus = canary;
    const snapshot = failureFixture(child);
    Object.assign(snapshot.approval, {
      credentialEnv: canary,
      key: canary,
      billingControl: canary,
    });
    const evidence = createCertificationFailure(snapshot);
    const json = JSON.stringify(evidence);
    expect(json).not.toContain(canary);
    expect(Buffer.byteLength(json, "utf8")).toBeLessThanOrEqual(4096);
    expect(evidence).toMatchObject({
      kind: "provider-certification-failure",
      evidenceLevel: "diagnostic-only",
      status: "failed",
      stage: "child-validate",
      commit: "a".repeat(40),
      child: { parentOutcome: "unknown", markerStatus: "unknown", structuredResultPresent: true },
    });
    expect(createCertificationFailure({ ...snapshot, stage: canary })).toMatchObject({
      stage: "unknown",
      child: null,
    });
  });

  it("失败证据只保留已知的操作人费用边界声明", () => {
    const snapshot = failureFixture();
    const billingControl = "operator-confirmed-alibaba-beijing-qwen-plus-free-quota-only";
    expect(createCertificationFailure(snapshot).approval).not.toHaveProperty("billingControl");
    expect(
      createCertificationFailure({
        ...snapshot,
        approval: { ...snapshot.approval, billingControl },
      }).approval,
    ).toMatchObject({ billingControl });
  });

  it("缺失或坏用量保持 unknown/null，保留有效的部分费用而不声称是完整账单", () => {
    const snapshot = failureFixture();
    snapshot.events.push(
      { type: "provider_request" },
      {
        type: "turn_end",
        inputTokens: -1,
        outputTokens: NaN,
        costUsd: Infinity,
      },
    );
    expect(createCertificationFailure(snapshot).usage).toMatchObject({
      completeness: "unknown",
      providerCallsObserved: 1,
      turnsObserved: 1,
      completeUsageTurns: 0,
      inputTokensObserved: null,
      outputTokensObserved: null,
      costUsdObserved: null,
    });
    snapshot.events.push({ type: "turn_end", costUsd: 0.03 }, { type: "retry", scope: "provider" });
    expect(createCertificationFailure(snapshot).usage).toMatchObject({
      completeness: "partial",
      costUsdObserved: 0.03,
      inputTokensObserved: null,
      outputTokensObserved: null,
      completeUsageTurns: 0,
      retriesObserved: 1,
    });
  });

  it("成功写入的一条固定前缀日志和独立 JSON 文件一致", async () => {
    await withChildFixture(async (context) => {
      const file = path.join(path.dirname(context.markerFile), "failure.json");
      const logs: string[] = [];
      await recordCertificationFailure(failureFixture(context), {
        writeLog: (line: string) => logs.push(line),
        writeArtifact: (json: string) => writeFile(file, json, "utf8"),
      });
      const json = await readFile(file, "utf8");
      expect(logs).toEqual([`COREMIND_CERTIFICATION_FAILURE ${json.trimEnd()}`]);
      expect(JSON.parse(json)).toMatchObject({
        status: "failed",
        evidenceLevel: "diagnostic-only",
      });
    });
  });

  it.each(["日志", "异步日志", "文件", "两者", "观察"])(
    "%s 输出异常不替换原失败，真实临时目录仍清理",
    async (fault) => {
      const original = new Error("原认证失败");
      let directory = "";
      let artifactCalled = false;
      let logCalled = false;
      const operation = withChildFixture(async (context) => {
        directory = path.dirname(context.markerFile);
        try {
          throw original;
        } catch (error) {
          const snapshot =
            fault === "观察"
              ? new Proxy(failureFixture(context), {
                  get() {
                    throw new Error("观察故障");
                  },
                })
              : failureFixture(context);
          await recordCertificationFailure(snapshot, {
            writeLog: () => {
              logCalled = true;
              if (fault === "日志" || fault === "两者") throw new Error("日志故障");
              if (fault === "异步日志") return Promise.reject(new Error("异步日志故障"));
            },
            writeArtifact: async () => {
              artifactCalled = true;
              if (fault === "文件" || fault === "两者") throw new Error("文件故障");
            },
          });
          throw error;
        }
      });
      await expect(operation).rejects.toBe(original);
      expect(logCalled).toBe(fault !== "观察");
      expect(artifactCalled).toBe(fault !== "观察");
      await expect(access(directory)).rejects.toMatchObject({ code: "ENOENT" });
    },
  );
});

function failureFixture(child?: ReturnType<typeof childFixture>) {
  return {
    version: "1.2.0",
    commit: "a".repeat(40),
    runtimeArtifactSha256: "b".repeat(64),
    candidateArtifactSha256: "c".repeat(64),
    runtimeDigest: `sha256:${"d".repeat(64)}`,
    artifactManifestDigest: `sha256:${"e".repeat(64)}`,
    stage: "child-validate",
    approval: { maxCostUsd: 1, maxDurationMs: 600_000, maxRetries: 0 },
    events: [] as Record<string, unknown>[],
    durationMs: 100,
    child,
  };
}

async function withChildFixture(run: (context: ReturnType<typeof childFixture>) => Promise<void>) {
  const directory = await mkdtemp(path.join(tmpdir(), "coremind-provider-child-test-"));
  if (
    path.dirname(path.resolve(directory)) !== path.resolve(tmpdir()) ||
    !path.basename(directory).startsWith("coremind-provider-child-test-")
  ) {
    throw new Error("测试清理路径越界");
  }
  try {
    const context = childFixture(path.join(directory, "marker.txt"));
    await writeFile(context.markerFile, context.marker, "utf8");
    await run(context);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function childFixture(markerFile = "unused") {
  return {
    markerFile,
    marker: "synthetic-marker",
    markerStatus: "not_checked",
    approvalsAllowed: 2,
    approvalsDenied: 0,
    events: [
      { type: "provider_request", agent: "parent" },
      { type: "provider_request", agent: "worker" },
      { type: "tool_call", agent: "parent", tool: "delegate" },
      { type: "tool_result", agent: "parent", tool: "delegate", isError: false },
      { type: "tool_call", agent: "worker", tool: "write" },
      { type: "tool_result", agent: "worker", tool: "write", isError: false },
    ],
    result: {
      outcome: { status: "succeeded" },
      childRuns: {
        nodes: [{ status: "joined", outcome: { status: "succeeded" }, result: { done: true } }],
        activeDescendants: 0,
        quiescent: true,
      },
    },
  };
}

describe("Provider 认证批准边界", () => {
  it("父模型消耗时间和费用后仍能划拨认证 Child，且不扩大批准上限", () => {
    const budget = new RunBudgetController(
      resolveRuntimeLimits({ runTimeoutMs: 120_000, maxCostUsd: 1, maxTokens: 80_000 }, {}),
      () => {},
    );
    budget.restore({ type: "turn_end", agent: "parent", costUsd: 0.1, tokens: 100 });
    const other = { tokens: 30_000, toolCalls: 1, steps: 4 };
    expect(() => budget.reserveChild({ ...other, wallTimeMs: 120_000, costUsd: 1 }, 1_000)).toThrow(
      "wallTimeMs",
    );
    expect(() => budget.reserveChild({ ...other, wallTimeMs: 60_000, costUsd: 1 }, 1_000)).toThrow(
      "costUsd",
    );
    const child = certificationChildBudget({ wallTimeMs: 120_000, costUsd: 1 });
    expect(() => budget.reserveChild({ ...other, ...child }, 1_000)).not.toThrow();
    expect(child.wallTimeMs).toBeLessThanOrEqual(120_000 - 1_000);
    expect(child.costUsd).toBeLessThanOrEqual(1 - 0.1);
  });
  it("批准边界不完整、费用声明无效或候选身份不一致时在联网前失败", () => {
    const approved = {
      provider: "alibaba-model-studio",
      model: "qwen-plus",
      credentialEnv: "COREMIND_CERT_API_KEY",
      maxCostUsd: "0.5",
      maxDurationMinutes: "15",
      alibabaFreeQuotaOnlyConfirmed: "true",
      expectedVersion: "0.7.0",
      expectedCommit: "a".repeat(40),
      expectedRuntimeArtifactSha256: "b".repeat(64),
    };
    const actual = {
      version: "0.7.0",
      commit: "a".repeat(40),
      runtimeArtifactSha256: "b".repeat(64),
    };

    for (const key of ["provider", "model", "credentialEnv", "maxCostUsd", "maxDurationMinutes"]) {
      expect(() => validateCertificationApproval({ ...approved, [key]: "" }, actual)).toThrow(
        `认证批准边界不完整：${key}`,
      );
    }
    expect(() =>
      validateCertificationApproval({ ...approved, expectedCommit: "c".repeat(40) }, actual),
    ).toThrow("认证候选提交与批准值不一致");
    expect(validateCertificationApproval(approved, actual)).toMatchObject({
      provider: "alibaba-model-studio",
      model: "qwen-plus",
      credentialEnv: "COREMIND_CERT_API_KEY",
      maxCostUsd: 0.5,
      maxDurationMs: 900_000,
      maxRetries: 0,
      billingControl: "operator-confirmed-alibaba-beijing-qwen-plus-free-quota-only",
    });
    for (const alibabaFreeQuotaOnlyConfirmed of [undefined, false, "false", 1, "1", "TRUE", ""]) {
      expect(() =>
        validateCertificationApproval({ ...approved, alibabaFreeQuotaOnlyConfirmed }, actual),
      ).toThrow("需操作人确认北京 qwen-plus");
    }
    expect(
      validateCertificationApproval({ ...approved, alibabaFreeQuotaOnlyConfirmed: true }, actual),
    ).toHaveProperty(
      "billingControl",
      "operator-confirmed-alibaba-beijing-qwen-plus-free-quota-only",
    );
    expect(() =>
      validateCertificationApproval({ ...approved, model: "qwen-turbo" }, actual),
    ).toThrow("需操作人确认北京 qwen-plus");
    expect(
      validateCertificationApproval(
        {
          ...approved,
          provider: "openai",
          model: "gpt-4.1-mini",
          alibabaFreeQuotaOnlyConfirmed: false,
        },
        actual,
      ),
    ).not.toHaveProperty("billingControl");
  });

  it("候选清单必须绑定批准提交、版本与 Runtime 包摘要", () => {
    const artifact = Buffer.from("candidate runtime artifact", "utf8");
    const artifactSha256 = createHash("sha256").update(artifact).digest("hex");
    const raw = `${JSON.stringify({
      schemaVersion: 1,
      version: "0.7.0",
      commit: "a".repeat(40),
      artifacts: [
        {
          kind: "npm",
          name: "coremind-runtime",
          version: "0.7.0",
          path: "coremind-runtime-0.7.0.tgz",
          sha256: artifactSha256,
        },
      ],
    })}\n`;

    expect(
      inspectCandidateManifest(raw, {
        version: "0.7.0",
        commit: "a".repeat(40),
        runtimeArtifactSha256: artifactSha256,
      }),
    ).toMatchObject({
      candidateArtifactPath: "coremind-runtime-0.7.0.tgz",
      candidateArtifactSha256: artifactSha256,
      artifactManifestDigest: expect.stringMatching(/^sha256:[0-9a-f]{64}$/u),
    });
    expect(() => verifyCandidateArtifact(artifact, artifactSha256)).not.toThrow();
    expect(() => verifyCandidateArtifact(Buffer.from("replaced"), artifactSha256)).toThrow(
      "候选 Runtime Artifact 实际摘要与清单不一致",
    );
    expect(() =>
      inspectCandidateManifest(raw, {
        version: "0.7.0",
        commit: "a".repeat(40),
        runtimeArtifactSha256: "c".repeat(64),
      }),
    ).toThrow("候选 Runtime Artifact 与批准值不一致");
    expect(() =>
      inspectCandidateManifest(raw.replace("coremind-runtime-0.7.0.tgz", "../runtime.tgz"), {
        version: "0.7.0",
        commit: "a".repeat(40),
        runtimeArtifactSha256: artifactSha256,
      }),
    ).toThrow("候选 Runtime Artifact 路径无效");
  });
});

describe("Provider 认证诊断", () => {
  it("父级处置错误保留 Child 根因并对整条诊断脱敏", () => {
    expect(() =>
      assertCertificationSucceeded(
        {
          outcome: { status: "paused", finishReason: "delegation_disposition_required" },
          childRuns: {
            nodes: [
              {
                agentName: "worker",
                outcome: {
                  status: "paused",
                  finishReason: "context_capability_conflict",
                  error: { message: "maxTokens 30000 超过模型输出上限 4096 sk-secret" },
                },
              },
            ],
          },
        },
        "父子场景",
        ["sk-secret"],
      ),
    ).toThrow(
      "Child worker: context_capability_conflict / maxTokens 30000 超过模型输出上限 4096 [REDACTED]",
    );
  });
  it("失败时保留终态、错误码和上游诊断", () => {
    expect(() =>
      assertCertificationSucceeded(
        {
          outcome: {
            status: "failed",
            finishReason: "agent_failed",
            error: { code: "agent_failed", message: "403 AccessDenied.Unpurchased" },
          },
        },
        "流式场景",
      ),
    ).toThrow("流式场景失败：agent_failed / agent_failed / 403 AccessDenied.Unpurchased");
    expect(() =>
      assertCertificationSucceeded(
        {
          outcome: {
            status: "failed",
            finishReason: "agent_failed",
            error: { code: "agent_failed", message: "upstream leaked sk-cert-secret" },
          },
        },
        "父子场景",
        ["sk-cert-secret"],
      ),
    ).toThrow("父子场景失败：agent_failed / agent_failed / upstream leaked [REDACTED]");
  });

  it("只为包含版本且三轮会话通过的完整结果生成证据", () => {
    const evidence = createCertificationEvidence({
      provider: "alibaba-model-studio",
      model: "qwen-plus",
      version: "0.2.0-rc.1",
      commit: "a".repeat(40),
      runtimeArtifactSha256: "b".repeat(64),
      testedAt: "2026-08-09T20:00:00.000Z",
      platform: "win32-x64",
      node: "v22.22.1",
      details: completeDetails(3),
      ...completeBoundEvidence(),
    });

    expect(evidence).toMatchObject({
      schemaVersion: 2,
      version: "0.2.0-rc.1",
      commit: "a".repeat(40),
      runtimeArtifactSha256: "b".repeat(64),
      details: { multiTurn: { passed: true, turns: 3 } },
      checks: expect.arrayContaining(["abort", "long-context", "cancel-convergence"]),
      secretsRecorded: false,
    });
  });

  it("拒绝缺少版本或不足三轮的认证证据", () => {
    expect(() =>
      createCertificationEvidence({
        provider: "alibaba-model-studio",
        model: "qwen-plus",
        version: "",
        testedAt: "2026-08-09T20:00:00.000Z",
        platform: "win32-x64",
        node: "v22.22.1",
        details: completeDetails(3),
      }),
    ).toThrow("缺少 CoreMind 版本");
    expect(() =>
      createCertificationEvidence({
        provider: "alibaba-model-studio",
        model: "qwen-plus",
        version: "0.2.0-rc.1",
        commit: "a".repeat(40),
        runtimeArtifactSha256: "b".repeat(64),
        testedAt: "2026-08-09T20:00:00.000Z",
        platform: "win32-x64",
        node: "v22.22.1",
        details: completeDetails(2),
      }),
    ).toThrow("至少需要三轮");
  });

  it("拒绝缺少完整父子产品链或取消收敛的证据", () => {
    const details = completeDetails(3);
    delete details.childRunCancel;

    expect(() =>
      createCertificationEvidence({
        provider: "alibaba-model-studio",
        model: "qwen-plus",
        version: "0.7.0",
        commit: "a".repeat(40),
        runtimeArtifactSha256: "b".repeat(64),
        testedAt: "2026-08-31T20:00:00.000Z",
        platform: "linux-x64",
        node: "v22.22.1",
        details,
        ...completeBoundEvidence(),
      }),
    ).toThrow("Provider 认证检查未通过：childRunCancel");
  });

  it("拒绝缺少候选制品、零重试用量或超出人工费用上限的证据", () => {
    const input = {
      provider: "alibaba-model-studio",
      model: "qwen-plus",
      version: "0.7.0",
      commit: "a".repeat(40),
      runtimeArtifactSha256: "b".repeat(64),
      testedAt: "2026-08-31T20:00:00.000Z",
      platform: "linux-x64",
      node: "v22.22.1",
      details: completeDetails(3),
      ...completeBoundEvidence(),
    };

    expect(() => createCertificationEvidence({ ...input, candidateArtifactSha256: "" })).toThrow(
      "缺少候选 Runtime Artifact SHA-256",
    );
    expect(() =>
      createCertificationEvidence({ ...input, usage: { ...input.usage, retries: 1 } }),
    ).toThrow("Provider 认证禁止自动重试");
    expect(() =>
      createCertificationEvidence({ ...input, usage: { ...input.usage, costUsd: 0.6 } }),
    ).toThrow("Provider 认证用量超过批准边界");
    for (const billingControl of [undefined, "", "zero-price", "operator-confirmed"]) {
      expect(() =>
        createCertificationEvidence({
          ...input,
          approval: { ...input.approval, billingControl },
        }),
      ).toThrow("缺少操作人确认的免费额度费用边界");
    }
    expect(() =>
      createCertificationEvidence({
        ...input,
        model: "qwen-turbo",
        approval: { ...input.approval, model: "qwen-turbo" },
      }),
    ).toThrow("缺少操作人确认的免费额度费用边界");
    const otherProvider = { provider: "openai", model: "gpt-4.1-mini" };
    expect(
      createCertificationEvidence({
        ...input,
        ...otherProvider,
        approval: { ...input.approval, ...otherProvider, billingControl: undefined },
      }),
    ).toMatchObject({ status: "passed", ...otherProvider });

    expect(createCertificationEvidence(input)).toMatchObject({
      checkId: "P0-20",
      evidenceLevel: "live-provider",
      runtimeDigest: `sha256:${"d".repeat(64)}`,
      artifactManifestDigest: `sha256:${"e".repeat(64)}`,
      candidateArtifactSha256: "f".repeat(64),
      approval: {
        maxRetries: 0,
        billingControl: "operator-confirmed-alibaba-beijing-qwen-plus-free-quota-only",
      },
      usage: { providerCalls: 10, retries: 0 },
    });
  });
});

describe("DeepSeek 人民币认证边界", () => {
  it("固定模型和凭据后单独保存人民币上限，不换算 SDK 美元估算门", () => {
    const { approved, actual } = deepSeekApprovalFixture();
    expect(validateCertificationApproval(approved, actual)).toMatchObject({
      provider: "deepseek",
      model: "deepseek-flash",
      credentialEnv: "DEEPSEEK_API_KEY",
      maxCostUsd: 0.5,
      maxCostCny: 10,
      billingCurrency: "CNY",
      billingControl: DEEPSEEK_BILLING_CONTROL,
      maxDurationMs: 600_000,
      maxRetries: 0,
    });
    expect(
      validateCertificationApproval({ ...approved, maxCostCny: "1.000001" }, actual).maxCostCny,
    ).toBe(1.000001);
  });

  it.each([
    { model: "deepseek-chat" },
    { credentialEnv: "COREMIND_CERT_API_KEY" },
    { maxCostCny: undefined },
    { maxCostCny: "" },
    { maxCostCny: "USD 0.5" },
    { maxCostCny: true },
    { maxCostCny: "0xA" },
    { maxCostCny: "0" },
    { maxCostCny: "-1" },
    { maxCostCny: "Infinity" },
    { maxCostCny: "0.0000009" },
  ])("批准不完整或误用币种时拒绝：%s", (invalid) => {
    const { approved, actual } = deepSeekApprovalFixture();
    expect(() => validateCertificationApproval({ ...approved, ...invalid }, actual)).toThrow();
  });

  it("鉴权场景只有新增一笔真实请求及 HTTP 401 才通过", () => {
    const before = { ...deepSeekBillingFixture(), requests: 8, authenticationRejections: 0 };
    const after = { ...before, requests: 9, authenticationRejections: 1 };
    expect(assertCertificationAuthentication(before, after)).toEqual({
      httpStatus: 401,
      requests: 1,
    });
    for (const invalid of [
      before,
      { ...after, requests: 8 },
      { ...after, requests: 10 },
      { ...after, authenticationRejections: 0 },
      { ...after, deniedRequests: 1 },
      { ...after, invalidResponses: 1 },
      { ...after, requests: NaN },
    ]) {
      expect(() => assertCertificationAuthentication(before, invalid)).toThrow("单次真实 401");
    }
  });

  it("用整数微元复算已结算费用与取消预留，只输出账本白名单", () => {
    const input = deepSeekEvidenceFixture();
    const result = createCertificationEvidence({
      ...input,
      billing: { ...input.billing, response: "PRIVATE-CANARY-SECRET" },
    });
    expect(result.billing).toEqual(input.billing);
    expect(JSON.stringify(result.billing)).not.toContain("PRIVATE-CANARY-SECRET");
  });

  it.each([
    { billing: undefined },
    { billing: { currency: "USD" } },
    { billing: { maxCostCny: 20 } },
    { billing: { requests: 11 } },
    { billing: { settledRequests: 0 } },
    { billing: { reservedCostCny: 0 } },
    { billing: { settledCostCny: 0.1 } },
    { billing: { exposureCny: 6.316032 } },
    { billing: { settledCostCny: 0.0100001 } },
    { billing: { deniedRequests: 1 } },
    { billing: { invalidResponses: 1 } },
    { billing: { authenticationRejections: 0 } },
    { billing: { requests: Number.MAX_SAFE_INTEGER + 1 } },
    { approval: { maxCostCny: 5 } },
    { approval: { billingCurrency: "USD" } },
    { approval: { model: "deepseek-chat" }, model: "deepseek-chat" },
    { approval: { credentialEnv: "COREMIND_CERT_API_KEY" } },
    { error: { httpStatus: 429 } },
    { error: { requests: 0 } },
    { error: { status: "succeeded" } },
  ])("拒绝被篡改或不完整的费用和鉴权证据：%s", (invalid) => {
    const input = deepSeekEvidenceFixture();
    const modified = {
      ...input,
      ...("model" in invalid ? { model: invalid.model } : {}),
      approval: { ...input.approval, ...invalid.approval },
      billing:
        "billing" in invalid && invalid.billing === undefined
          ? undefined
          : { ...input.billing, ...invalid.billing },
      details: { ...input.details, error: { ...input.details.error, ...invalid.error } },
    };
    expect(() => createCertificationEvidence(modified)).toThrow();
  });

  it("失败账本仍是诊断，未知字段和字符串不能进入 4 KiB 摘要", () => {
    const snapshot = failureFixture();
    const canary = "PRIVATE-CANARY-SECRET";
    const input = deepSeekEvidenceFixture();
    const failure = createCertificationFailure({
      ...snapshot,
      approval: input.approval,
      billing: { ...input.billing, currency: canary, settledCostCny: canary, body: canary },
    });
    expect(failure).toMatchObject({
      evidenceLevel: "diagnostic-only",
      approval: {
        billingControl: DEEPSEEK_BILLING_CONTROL,
        billingCurrency: "CNY",
        maxCostCny: 10,
      },
      billing: { currency: "unknown", settledCostCny: null, retainedReservations: 3 },
      usage: { completeness: "unknown" },
    });
    const json = JSON.stringify(failure);
    expect(json).not.toContain(canary);
    expect(Buffer.byteLength(json, "utf8")).toBeLessThanOrEqual(4096);
  });
});

function deepSeekApprovalFixture() {
  return {
    approved: {
      provider: "deepseek",
      model: "deepseek-flash",
      credentialEnv: "DEEPSEEK_API_KEY",
      maxCostUsd: "0.5",
      maxCostCny: "10",
      maxDurationMinutes: "10",
      expectedVersion: "1.4.0",
      expectedCommit: "a".repeat(40),
      expectedRuntimeArtifactSha256: "b".repeat(64),
    },
    actual: { version: "1.4.0", commit: "a".repeat(40), runtimeArtifactSha256: "b".repeat(64) },
  };
}

function deepSeekBillingFixture() {
  return {
    billingControl: DEEPSEEK_BILLING_CONTROL,
    currency: "CNY",
    maxCostCny: 10,
    requests: 10,
    settledRequests: 7,
    retainedReservations: 3,
    settledCostCny: 0.01,
    reservedCostCny: 6.316032,
    exposureCny: 6.326032,
    deniedRequests: 0,
    invalidResponses: 0,
    authenticationRejections: 1,
  };
}

function deepSeekEvidenceFixture() {
  const { approved, actual } = deepSeekApprovalFixture();
  return {
    ...completeBoundEvidence(),
    ...actual,
    provider: "deepseek",
    model: "deepseek-flash",
    testedAt: "2026-11-09T10:00:00.000Z",
    platform: "linux-x64",
    node: "v22.23.3",
    approval: validateCertificationApproval(approved, actual),
    details: {
      ...completeDetails(3),
      error: { passed: true, status: "failed", httpStatus: 401, requests: 1 },
    },
    billing: deepSeekBillingFixture(),
  };
}

describe("Provider 认证台账", () => {
  it("保留同日同版本不同候选，重复认证只更新同一候选", () => {
    const evidence = createCertificationEvidence({
      provider: "alibaba-model-studio",
      model: "qwen-plus",
      version: "0.3.0-rc.2",
      commit: "a".repeat(40),
      runtimeArtifactSha256: "b".repeat(64),
      testedAt: "2026-08-12T18:00:00.000Z",
      platform: "win32-x64",
      node: "v22.22.1",
      details: completeDetails(3),
      ...completeBoundEvidence(),
    });
    const ledger = upsertCertificationRecord(
      {
        schemaVersion: 2,
        updatedAt: "2026-08-11",
        criteria: evidence.checks,
        certifications: [{ id: "alibaba-model-studio", version: "0.3.0-rc.2", evidence: "old" }],
      },
      evidence,
      "https://example.test/evidence.json",
    );

    const second = {
      ...evidence,
      commit: "c".repeat(40),
      candidateArtifactSha256: "a".repeat(64),
    };
    expect(certificationEvidenceFilename(evidence)).not.toBe(certificationEvidenceFilename(second));
    expect(certificationEvidenceFilename(evidence)).toBe(
      certificationEvidenceFilename({ ...evidence, testedAt: "2026-08-13T00:00:00.000Z" }),
    );
    const both = upsertCertificationRecord(ledger, second, "https://example.test/second.json");
    const repeated = upsertCertificationRecord(
      both,
      evidence,
      "https://example.test/evidence.json",
    );
    expect(repeated.updatedAt).toBe("2026-08-12");
    expect(repeated.certifications.map((item) => item.evidence)).toEqual([
      "old",
      "https://example.test/second.json",
      "https://example.test/evidence.json",
    ]);
    expect(repeated.certifications.at(-1)).toMatchObject({
      commit: "a".repeat(40),
      runtimeArtifactSha256: "b".repeat(64),
    });
  });
});

function completeBoundEvidence() {
  return {
    candidateArtifactSha256: "f".repeat(64),
    runtimeDigest: `sha256:${"d".repeat(64)}`,
    artifactManifestDigest: `sha256:${"e".repeat(64)}`,
    ref: "https://github.com/Eclipseic1848/CoreMind/actions/runs/1",
    approval: {
      provider: "alibaba-model-studio",
      model: "qwen-plus",
      credentialEnv: "COREMIND_CERT_API_KEY",
      maxCostUsd: 0.5,
      maxDurationMs: 900_000,
      maxRetries: 0,
      billingControl: "operator-confirmed-alibaba-beijing-qwen-plus-free-quota-only",
    },
    usage: {
      providerCalls: 10,
      inputTokens: 800,
      outputTokens: 200,
      totalTokens: 1_000,
      costUsd: 0.1,
      durationMs: 120_000,
      retries: 0,
    },
  };
}

function completeDetails(turns: number) {
  return {
    streaming: { passed: true },
    toolCall: { passed: true },
    structuredResult: { passed: true },
    multiTurn: { passed: true, turns },
    abort: { passed: true },
    error: { passed: true },
    longContext: { passed: true },
    childRun: {
      passed: true,
      parentProviderCalls: 2,
      delegationToolCalled: true,
      childProviderCalls: 2,
      childTool: "write",
      childToolCompleted: true,
      childOutcome: "succeeded",
      joined: true,
      quiescent: true,
      structuredResultSha256: "c".repeat(64),
    },
    childRunCancel: {
      passed: true,
      abortTriggeredAt: "child_text_delta",
      parentOutcome: "paused",
      childOutcome: "aborted",
      activeDescendants: 0,
      executionConverged: true,
      convergenceMs: 120,
      maxConvergenceMs: 5_000,
    },
  };
}
