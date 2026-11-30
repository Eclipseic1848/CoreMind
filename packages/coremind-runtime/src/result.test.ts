import { describe, expect, it } from "vitest";
import type { CoreMindEvent } from "./events.js";
import {
  analyzeRunMetrics,
  assessConfiguredReleaseReadiness,
  assessReleaseReadiness,
  type EvaluationReport,
} from "./result.js";

describe("assessReleaseReadiness", () => {
  const outcome = { status: "succeeded", finishReason: "done" } as const;
  it.each([
    { passed: [true], ready: true },
    { passed: [false], ready: false },
    { passed: [true, false], ready: false },
    { passed: [], threshold: 0, ready: false },
    { passed: [true, false], threshold: 0.5, ready: true },
    { passed: [true], findings: ["未解决"], ready: false },
    { passed: [false], reported: 1, ready: false },
    { passed: [true, false], reported: 0, threshold: 0, ready: false },
  ])("根据场景、门槛和安全发现判断发布：%j", ({ passed, threshold, findings, reported, ready }) => {
    const evaluation: EvaluationReport = {
      profile: "strict" as const,
      scenarioResults: passed.map((result, i) => ({ id: String(i), passed: result })),
      qualityScores: reported === undefined ? {} : { passRate: reported },
      securityFindings: findings ?? [],
    };
    const assessment =
      threshold === undefined
        ? assessReleaseReadiness(outcome, evaluation)
        : assessConfiguredReleaseReadiness(outcome, evaluation, threshold);
    expect(assessment.ready).toBe(ready);
    expect(
      assessReleaseReadiness({ status: "failed", finishReason: "failed" }, evaluation).ready,
    ).toBe(false);
  });
});

describe("analyzeRunMetrics", () => {
  it.each([
    { trace: { tokens: 45 }, usage: {}, tokens: 45, cost: undefined },
    { trace: { costUsd: 0.34 }, usage: {}, tokens: undefined, cost: 0.34 },
    { trace: {}, usage: {}, tokens: undefined, cost: undefined },
    {
      trace: { tokens: 0, costUsd: 0 },
      usage: { totalTokens: 50, cost: { total: 1 } },
      tokens: 0,
      cost: 0,
    },
    { trace: { tokens: 45 }, usage: { cost: { total: 0.25 } }, tokens: 45, cost: 0.25 },
    { trace: { costUsd: 0.34 }, usage: { totalTokens: 7 }, tokens: 7, cost: 0.34 },
    { trace: {}, usage: { totalTokens: 0 }, tokens: 0, cost: undefined },
    { trace: {}, usage: { cost: { total: 0 } }, tokens: undefined, cost: 0 },
    {
      trace: {},
      usage: { input: 2, output: 1, cacheRead: 3, cacheWrite: 0 },
      tokens: 6,
      cost: undefined,
    },
  ])("用量与费用按字段选择有观测的来源：%j", ({ trace, usage, tokens, cost }) => {
    const messages = [{ role: "assistant", usage }];
    const metrics = analyzeRunMetrics(
      [{ type: "turn_end", agent: "main", ...trace }],
      messages,
      1,
      0,
    );
    expect(metrics.tokens).toBe(tokens);
    expect(metrics.costUsd).toBe(cost);
    expect(Object.hasOwn(metrics, "tokens")).toBe(tokens !== undefined);
    expect(Object.hasOwn(metrics, "costUsd")).toBe(cost !== undefined);
  });

  it("分别记录输入、输出、真实缓存命中、压缩摘要与 Artifact", () => {
    const events: CoreMindEvent[] = [
      { type: "context_prefix", agent: "main", fingerprint: "prefix-a" },
      {
        type: "context_budget_resolved",
        providerId: "probe",
        modelId: "model-a",
        capabilityFingerprint: "capability-a",
        source: "explicit_config",
        confidence: "declared",
        effectiveContextWindow: 8192,
        reservedOutputTokens: 1024,
        availableInputTokens: 6000,
        messageTokens: 2000,
        stablePrefixTokens: 300,
        toolSchemaTokens: 400,
        structuredOutputTokens: 0,
        multimodalTokens: 0,
        protocolOverheadTokens: 100,
        safetyMarginTokens: 368,
        estimator: "pi-agent-core-estimate-v1",
        evidence: [],
      },
      {
        type: "turn_end",
        agent: "main",
        tokens: 20,
        inputTokens: 12,
        outputTokens: 5,
        cacheReadTokens: 3,
        cacheWriteTokens: 0,
        promptCacheStatus: "available",
      },
      {
        type: "context_compacted",
        beforeTokens: 100,
        afterTokens: 40,
        removedMessages: 4,
        strategy: "deterministic-v1",
        reason: "threshold",
        summaryFingerprint: "summary-a",
      },
      {
        type: "artifact_created",
        artifactId: "artifact-a",
        status: "stored",
        sizeBytes: 1024,
        relativePath: ".coremind/artifacts/artifact-a.log",
        sha256: "hash",
        mediaType: "text/plain",
        redaction: "none",
        tool: "bash",
      },
    ];

    const metrics = analyzeRunMetrics(events, [], 10, 0);

    expect(metrics.context).toEqual({
      inputTokens: 12,
      outputTokens: 5,
      cacheReadTokens: 3,
      cacheWriteTokens: 0,
      promptCacheStatus: "available",
      compactions: 1,
      lastSummaryFingerprint: "summary-a",
      stablePrefixFingerprints: ["prefix-a"],
      lastBudget: {
        providerId: "probe",
        modelId: "model-a",
        capabilityFingerprint: "capability-a",
        source: "explicit_config",
        confidence: "declared",
        effectiveContextWindow: 8192,
        reservedOutputTokens: 1024,
        availableInputTokens: 6000,
        messageTokens: 2000,
        estimator: "pi-agent-core-estimate-v1",
      },
    });
    expect(metrics.artifacts).toEqual({ stored: 1, blocked: 0, totalBytes: 1024 });
  });

  it("Provider 未声明缓存能力时保持 unavailable 且不伪造命中", () => {
    const metrics = analyzeRunMetrics(
      [
        {
          type: "turn_end",
          agent: "main",
          inputTokens: 10,
          outputTokens: 2,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          promptCacheStatus: "unavailable",
        },
      ],
      [],
      10,
      0,
    );

    expect(metrics.context?.promptCacheStatus).toBe("unavailable");
    expect(metrics.context?.cacheReadTokens).toBe(0);
    expect(metrics.context?.cacheWriteTokens).toBe(0);
  });

  it("准入拒绝计数记入 metrics.rejectedAfterAbort；为 0 时不出现", () => {
    const metrics = analyzeRunMetrics([], [], 1, 0, 3);
    const zero = analyzeRunMetrics([], [], 1, 0, 0);

    expect(metrics.rejectedAfterAbort).toBe(3);
    expect(zero.rejectedAfterAbort).toBeUndefined();
  });
});
