import type { QualityConfig } from "coremind-config";
import { normalizeDependencyUsage } from "./dependency-adapter.js";
import type { ErrorCode } from "./errors.js";
import type { CoreMindEvent } from "./events.js";
import type { CoreMindMessage } from "./public-message.js";

export type RunStatus =
  | "succeeded"
  | "failed"
  | "paused"
  | "aborted"
  | "timeout"
  | "budget_exceeded";

/** 运行是否以及为何结束；不与质量评分混在一起。 */
export interface RunOutcome {
  status: RunStatus;
  finishReason: string;
  error?: { code: ErrorCode; message: string; audit?: { originalCode: string } };
}

/** 可观测的执行成本与规模，不对业务正确性作判断。 */
export interface RunMetrics {
  durationMs: number;
  turns: number;
  steps: { total: number; succeeded: number; failed: number };
  toolCalls: number;
  toolFailures: number;
  retries: number;
  tokens?: number;
  costUsd?: number;
  outputChars: number;
  context?: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    promptCacheStatus: "available" | "unavailable" | "unknown";
    compactions: number;
    lastSummaryFingerprint?: string;
    stablePrefixFingerprints: string[];
    lastBudget?: {
      providerId: string;
      modelId: string;
      capabilityFingerprint: string;
      source: "locked_catalog" | "explicit_config" | "provider_metadata" | "conservative_fallback";
      confidence: "verified" | "declared" | "assumed";
      effectiveContextWindow: number;
      reservedOutputTokens: number;
      availableInputTokens: number;
      messageTokens: number;
      estimator: "pi-agent-core-estimate-v1";
    };
  };
  artifacts?: { stored: number; blocked: number; totalBytes: number };
  /** 取消收敛：事件准入拒绝写入的迟到终态事件数（规格 03 §3） */
  rejectedAfterAbort?: number;
}

export interface ScenarioResult {
  id: string;
  passed: boolean;
  score?: number;
  reason?: string;
}

/** 业务评测与安全发现；没有运行评测时保持空数组，绝不伪造通过。 */
export interface EvaluationReport {
  profile: "development" | "standard" | "strict";
  scenarioResults: ScenarioResult[];
  qualityScores: Record<string, number>;
  securityFindings: string[];
}

/** 发布判断与普通运行成功分离。 */
export interface ReleaseReadiness {
  ready: boolean;
  blockers: string[];
  warnings: string[];
  overrideRecord?: { reason: string; recordedAt: string };
}

export function analyzeRunMetrics(
  events: CoreMindEvent[],
  messages: CoreMindMessage[],
  durationMs: number,
  outputChars: number,
  rejectedAfterAbort = 0,
): RunMetrics {
  let turns = 0;
  let stepsTotal = 0;
  let stepsSucceeded = 0;
  let stepsFailed = 0;
  let toolCalls = 0;
  let toolFailures = 0;
  let retries = 0;
  let traceTokens: number | undefined;
  let traceCostUsd: number | undefined;
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let promptCacheStatus: "available" | "unavailable" | "unknown" = "unknown";
  let compactions = 0;
  let lastSummaryFingerprint: string | undefined;
  const stablePrefixFingerprints = new Set<string>();
  let lastBudget: NonNullable<RunMetrics["context"]>["lastBudget"];
  let artifactsStored = 0;
  let artifactsBlocked = 0;
  let artifactBytes = 0;

  for (const event of events) {
    switch (event.type) {
      case "turn_end":
        turns += 1;
        if (event.tokens !== undefined) {
          traceTokens = (traceTokens ?? 0) + event.tokens;
        }
        if (event.costUsd !== undefined) {
          traceCostUsd = (traceCostUsd ?? 0) + event.costUsd;
        }
        inputTokens += event.inputTokens ?? 0;
        outputTokens += event.outputTokens ?? 0;
        cacheReadTokens += event.cacheReadTokens ?? 0;
        cacheWriteTokens += event.cacheWriteTokens ?? 0;
        if (event.promptCacheStatus) promptCacheStatus = event.promptCacheStatus;
        break;
      case "context_compacted":
        compactions += 1;
        lastSummaryFingerprint = event.summaryFingerprint;
        break;
      case "context_budget_resolved":
        lastBudget = {
          providerId: event.providerId,
          modelId: event.modelId,
          capabilityFingerprint: event.capabilityFingerprint,
          source: event.source,
          confidence: event.confidence,
          effectiveContextWindow: event.effectiveContextWindow,
          reservedOutputTokens: event.reservedOutputTokens,
          availableInputTokens: event.availableInputTokens,
          messageTokens: event.messageTokens,
          estimator: event.estimator,
        };
        break;
      case "context_prefix":
        stablePrefixFingerprints.add(event.fingerprint);
        break;
      case "artifact_created":
        artifactBytes += event.sizeBytes;
        if (event.status === "stored") artifactsStored += 1;
        else artifactsBlocked += 1;
        break;
      case "step_end":
        stepsTotal += 1;
        if (event.ok) stepsSucceeded += 1;
        else stepsFailed += 1;
        break;
      case "tool_call":
        toolCalls += 1;
        break;
      case "tool_result":
        if (event.isError) toolFailures += 1;
        break;
      case "retry":
        retries += 1;
        break;
    }
  }

  let tokens = traceTokens;
  let costUsd = traceCostUsd;
  if (traceTokens === undefined || traceCostUsd === undefined) {
    for (const message of messages) {
      const { usage } = message as typeof message & {
        usage?: Parameters<typeof normalizeDependencyUsage>[0];
      };
      if (message.role !== "assistant" || !usage) continue;
      if (traceTokens === undefined) {
        const { contextTokens } = normalizeDependencyUsage(usage);
        const observed = Number.isFinite(contextTokens) ? contextTokens : usage.totalTokens;
        if (Number.isFinite(observed)) tokens = (tokens ?? 0) + observed;
      }
      if (traceCostUsd === undefined && Number.isFinite(usage.cost?.total)) {
        costUsd = (costUsd ?? 0) + usage.cost.total;
      }
    }
  }

  return {
    durationMs,
    turns,
    steps: { total: stepsTotal, succeeded: stepsSucceeded, failed: stepsFailed },
    toolCalls,
    toolFailures,
    retries,
    ...(tokens !== undefined ? { tokens } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
    outputChars,
    context: {
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      promptCacheStatus,
      compactions,
      ...(lastSummaryFingerprint ? { lastSummaryFingerprint } : {}),
      stablePrefixFingerprints: [...stablePrefixFingerprints].sort(),
      ...(lastBudget ? { lastBudget } : {}),
    },
    artifacts: { stored: artifactsStored, blocked: artifactsBlocked, totalBytes: artifactBytes },
    ...(rejectedAfterAbort > 0 ? { rejectedAfterAbort } : {}),
  };
}

export function createEvaluationReport(
  quality: QualityConfig | undefined,
  metrics: RunMetrics,
): EvaluationReport {
  const toolReliability =
    metrics.toolCalls === 0 ? 1 : (metrics.toolCalls - metrics.toolFailures) / metrics.toolCalls;
  return {
    profile: quality?.profile ?? "standard",
    scenarioResults: [],
    qualityScores: { execution: 1, toolReliability },
    securityFindings: [],
  };
}

export function assessReleaseReadiness(
  outcome: RunOutcome,
  evaluation: EvaluationReport,
): ReleaseReadiness {
  return assessConfiguredReleaseReadiness(outcome, evaluation);
}

export function assessConfiguredReleaseReadiness(
  outcome: RunOutcome,
  evaluation: EvaluationReport,
  minScenarioPassRate?: number,
): ReleaseReadiness {
  const assessment = assessEvaluationReadiness(evaluation, minScenarioPassRate);
  if (outcome.status === "succeeded") return assessment;
  return {
    ...assessment,
    ready: false,
    blockers: [`运行状态为 ${outcome.status}`, ...assessment.blockers],
  };
}

export function assessEvaluationReadiness(
  evaluation: EvaluationReport,
  minScenarioPassRate = 1,
): ReleaseReadiness {
  const blockers: string[] = [];
  const scenarios = evaluation.scenarioResults;
  if (scenarios.length === 0) blockers.push("尚未执行场景评测");
  else {
    // 套件按实际尝试次数加权；仅包含场景判定的旧报告按每个场景一次计。
    const scores = scenarios.map((scenario) => scenario.score ?? Number(scenario.passed));
    const reportedRate = evaluation.qualityScores.passRate;
    const passRate =
      reportedRate ?? scenarios.filter((scenario) => scenario.passed).length / scenarios.length;
    if (
      !Number.isFinite(minScenarioPassRate) ||
      minScenarioPassRate < 0 ||
      minScenarioPassRate > 1
    ) {
      blockers.push("场景通过率门槛无效");
    } else if (
      reportedRate !== undefined &&
      (!Number.isFinite(passRate) ||
        passRate < 0 ||
        passRate > 1 ||
        (passRate === 0 && scenarios.some((scenario) => scenario.passed)) ||
        (passRate === 1 && scenarios.some((scenario) => !scenario.passed)) ||
        scores.every((score) => score < passRate) ||
        scores.every((score) => score > passRate))
    ) {
      blockers.push("场景通过率与场景结果不一致");
    } else if (passRate < minScenarioPassRate) {
      blockers.push(`场景通过率 ${passRate} 低于门槛 ${minScenarioPassRate}`);
    }
  }
  if (evaluation.securityFindings.length > 0) blockers.push("存在未解决的安全发现");
  return { ready: blockers.length === 0, blockers, warnings: [] };
}

export function formatMetrics(metrics: RunMetrics): string {
  const parts: string[] = [];
  if (metrics.steps.total > 0) {
    parts.push(
      metrics.steps.failed > 0
        ? `${metrics.steps.succeeded}/${metrics.steps.total} 步骤成功（${metrics.steps.failed} 失败）`
        : `${metrics.steps.total} 步骤全部成功`,
    );
  }
  parts.push(
    metrics.toolFailures > 0
      ? `工具 ${metrics.toolCalls} 次调用（${metrics.toolFailures} 失败）`
      : `工具 ${metrics.toolCalls} 次调用`,
  );
  parts.push(`耗时 ${(metrics.durationMs / 1000).toFixed(1)}s`);
  if (metrics.tokens !== undefined) {
    parts.push(`约 ${metrics.tokens.toLocaleString("en-US")} tokens`);
  }
  if (metrics.costUsd !== undefined) parts.push(`$${metrics.costUsd.toFixed(4)}`);
  parts.push(`输出 ${metrics.outputChars} 字`);
  return parts.join(" · ");
}
