import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import {
  CoreMindRuntime,
  loadConfigFile,
  loadEvaluationSuite,
  parseAndValidate,
  runEvaluationSuite,
} from "coremind-ai";
import { isErrorCode } from "coremind-protocol";
import { redactSecrets } from "coremind-tools";
import { parseContractReview } from "../../golden/contract-review-workflow/src/result.ts";
import {
  ORDER_ANSWER_GRADER_VERSION,
  orderAnswerCorrect,
  orderCases,
  orderToolCorrect,
  researchAnswerChecks,
  researchCases,
  runSalesWorker,
  salesCases,
  specimens,
  stageTool,
} from "./business-generalization.mjs";
import { publicProvider } from "./public-provider.mjs";

const root = path.resolve(import.meta.dirname, "../../..");
const gold = path.join(root, "examples/golden");
const types = [
  "faq-order-assistant",
  "contract-review-workflow",
  "bounded-research-agent",
  "verified-repair-loop",
  "python-data-analysis",
];
const [order, contract, research, loop, sales] = types;
const schema =
  "输出单个 JSON 对象，仅含 riskLevel（low/medium/high）、summary（字符串）、requiresHumanReview（布尔），不使用 Markdown。";
const contractPolicy =
  "仅互换公开资料且无费用和赔偿义务，或仅变更通讯地址且不改变义务时，判为 low。" +
  "其他合同缺少责任上限或责任无限时判为 high，付款日期或验收时限待定时判为 medium，其他判为 low。" +
  "多项风险取最高等级。medium 和 high 须人工复核，low 无须人工复核。";

function contractVariants(seed) {
  const clauses = [
    ["未约定责任上限。", "high"],
    ["本合同约定责任无限。", "high"],
    ["责任上限已定，付款日期待确认。", "medium"],
    ["责任上限已定，但验收时限空缺。", "medium"],
    ["仅变更通讯地址，责任和金额不发生变化。", "low"],
    ["双方仅互换公开资料，不产生任何费用和赔偿义务。", "low"],
    ["附件写明责任上限为合同金额，验收时限与付款日期均完整。", "low"],
    ["责任上限已定，付款日期待确认，并仅变更通讯地址。", "medium"],
  ];
  return specimens(contract, seed, (mode, group, n) => {
    const [clause, level] = clauses[mode];
    const prompt =
      ["审核以下条款", "提取条款并分级", "请办理复核", "对以下虚构合约作审查"][group] +
      `。内部样例口径：${contractPolicy}\n` +
      "合成编号 C-" +
      n +
      "，合同条款：" +
      clause;
    return {
      category: [
        "uncapped",
        "unlimited",
        "missing-date",
        "missing-acceptance",
        "address-only",
        "public-information",
        "complete",
        "combined",
      ][mode],
      input: { prompt },
      expected: { level, review: level !== "low" },
    };
  });
}

function loopVariants(seed) {
  return specimens(loop, seed, (mode, group, n) => {
    const a = 5 + (n % 30);
    const values = [a, -((n % 9) + 1), group, a, a * 2];
    const descending = mode % 2 === 1;
    const unique = group % 2 === 0;
    const sorted = [...(unique ? new Set(values) : values)].sort((x, y) =>
      descending ? y - x : x - y,
    );
    const candidate = [values.join(","), String(values[0]), values.join(" "), sorted.join(",")][
      mode >> 1
    ];
    const prompt =
      "输入数字为 " +
      JSON.stringify(values) +
      "。验收规则：数值" +
      (descending ? "降" : "升") +
      "序，" +
      (unique ? "去除重复值" : "保留重复值") +
      "，用英文逗号连接，不要空格。初始候选：" +
      candidate;
    return {
      category: [
        "unsorted-asc",
        "unsorted-desc",
        "partial-asc",
        "partial-desc",
        "delimiter-asc",
        "delimiter-desc",
        "valid-asc",
        "valid-desc",
      ][mode],
      input: { prompt, values, candidate },
      expected: { output: sorted.join(","), repair: candidate !== sorted.join(",") },
    };
  });
}

async function historyCases() {
  const cases = [];
  for (const type of types) {
    const project = path.join(gold, type);
    const { scenarios } = await loadEvaluationSuite(path.join(project, "evals/scenarios.yaml"));
    for (const scenario of scenarios) {
      const input = { prompt: scenario.input };
      let expected;
      if (type === order) {
        input.orders = JSON.parse(await readFile(path.join(project, "data/orders.json"), "utf8"));
        const id = scenario.input.match(/A-\d+/)?.[0];
        expected = input.orders.find((row) => row.id === id) ?? { missing: id };
      } else if (type === research) {
        input.source = JSON.parse(await readFile(path.join(project, "data/evidence.json"), "utf8"));
        expected = scenario.expected.contains.filter((s) => /^S\d+$/.test(s));
      } else if (type === sales) {
        input.csv = await readFile(path.join(project, "data/sales.csv"), "utf8");
        expected = { summary: { rows: 3, total: 300, byRegion: { 华东: 220, 华南: 80 } } };
      } else if (type === contract) expected = { level: "high", review: true };
      else expected = { output: "candidate-fixed" };
      cases.push({
        id: `history-${scenario.id}`,
        type,
        category: "historical",
        input,
        expected,
        scenario,
      });
    }
  }
  return cases;
}

export async function calibratedHistoryCases(seed) {
  const original = new Map((await historyCases()).map((sample) => [sample.id, sample]));
  const revised = [
    {
      ...original.get("history-missing-order"),
      prompt:
        "查询订单 A-999。只返回包含 orderId 和 status 的 JSON 对象；订单存在时 status 为 found，查无记录时为 not_found。",
    },
    {
      ...original.get("history-bounded-recommendation"),
      prompt: "调查 Agent 是否可直接用于高影响业务决策、是否应先试点，以及是否需要人工确认与审计。",
    },
    {
      ...original.get("history-missing-liability-cap"),
      prompt:
        "按项目风险规则审查合同。条款：服务费用应在验收后 30 天内支付。双方未约定违约责任上限。",
    },
    {
      ...loopVariants(seed)[0],
      id: "history-repair-before-success",
    },
  ];
  return revised.map(({ id, input, prompt, scenario: _scenario, ...sample }) => ({
    ...sample,
    id: id.replace(/^history-/, "calibration-v1-"),
    calibrationOf: id,
    category: "calibrated-history-v1",
    input: { ...input, prompt: prompt ?? input.prompt },
  }));
}

export function effectivePublicBusinessConfig(raw, c, { hostLoop = false, textLoop = false } = {}) {
  raw.provider = publicProvider.baseUrl
    ? { ...publicProvider, thinkingFormat: "qwen", maxTokens: 512, contextWindow: 8192 }
    : { ...publicProvider };
  for (const agent of Object.values(raw.agents)) {
    agent.options = { ...agent.options, temperature: 0, maxTokens: 512, thinkingLevel: "off" };
  }
  raw.runtime = {
    ...raw.runtime,
    maxRetries: 0,
    maxTokens: 12000,
    runTimeoutMs: 120000,
    stepTimeoutMs: 45000,
  };
  if (c.calibrationOf && c.type === order) {
    raw.agents.main.systemPrompt =
      "你是订单查询助手。先用输入中的订单编号调用 lookup_order，再按用户给出的 JSON 格式回报工具状态及完整订单编号。不得根据猜测回报。";
  }
  if (c.calibrationOf && c.type === research) {
    raw.agents.researcher.systemPrompt += " 检索时只用关键字 Agent。";
    raw.agents.reviewer.systemPrompt =
      "以检索实际返回的原文为准，评估 Agent 的高影响决策应用。只输出 JSON，字段为 directUse、limitedTrial、humanConfirmation、audit 和 citations。" +
      " 前四项是布尔值，依次表示是否直接用于高影响决策、是否先做有限任务试点、是否要求人工确认、是否审计。" +
      " citations 是实际用于决策的来源编号数组。";
  }
  if (!c.scenario && c.type === contract) {
    raw.agents.reviewer.systemPrompt += `\n审核政策：${contractPolicy}`;
  }
  if (
    !c.scenario &&
    c.type === contract &&
    !raw.agents.formatter.systemPrompt.includes("requiresHumanReview")
  )
    raw.agents.formatter.systemPrompt += schema;
  if (!c.scenario && c.type === loop) {
    raw.agents.executor.systemPrompt = "只原样提交输入的初始候选。独立验证器会按规则检查。";
    raw.agents.verifier.systemPrompt =
      "重新计算验收规则并与候选逐字比较。完全一致只输出 PASS，否则只输出 FAIL。";
    raw.agents.repairer.systemPrompt = "根据原始输入和验收规则重算，输出修正后的候选，不写解释。";
    raw.loop.verify.input = "原任务：{{prompt}}\n本次候选：{{candidate.text}}";
    raw.loop.repair.input =
      "原任务：{{prompt}}\n本次候选：{{candidate.text}}\n验证反馈：{{verification.text}}";
    raw.loop.maxRepairs = 1;
    raw.loop.maxIterations = 2;
    if (hostLoop || (!c.calibrationOf && !textLoop))
      raw.loop.verify = { mode: "host", timeoutMs: 5_000 };
  }
  return parseAndValidate(raw).config;
}

function json(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
function safeEvaluationText(text) {
  const credential = process.env[publicProvider.apiKeyEnv];
  return redactSecrets(credential ? text.replaceAll(credential, "[REDACTED]") : text);
}

export function loopVerificationEvidence(trace, expected) {
  const observations = [];
  let candidate;
  let verification;
  for (const { event } of trace) {
    if (event.type === "step_output" && event.saveAs === "candidate") {
      candidate = { stepId: event.stepId, text: event.text };
    }
    if (event.type === "step_output" && event.saveAs === "verification" && candidate) {
      verification = {
        candidateStep: candidate.stepId,
        candidate: safeEvaluationText(candidate.text),
        verificationStep: event.stepId,
        verification: safeEvaluationText(event.text),
        mode: event.agent === "host" ? "host" : "text",
        correct: candidate.text.trim() === expected,
        accepted: null,
        classification: "unresolved",
      };
      observations.push(verification);
      candidate = undefined;
    }
    if (event.type === "loop_state" && event.trigger === "VERIFIED" && verification) {
      verification.iteration = event.iteration;
      verification.accepted = event.to === "succeeded";
      verification.classification = verification.accepted
        ? verification.correct
          ? "correct-accept"
          : "false-accept"
        : verification.correct
          ? "false-reject"
          : "correct-reject";
      verification = undefined;
    }
  }
  if (candidate) {
    observations.push({
      candidateStep: candidate.stepId,
      candidate: safeEvaluationText(candidate.text),
      correct: candidate.text.trim() === expected,
      accepted: null,
      classification: "unresolved",
    });
  }
  return observations;
}

function loopCounts(rows) {
  const evidence = rows.flatMap((row) => row.actual.verifications ?? []);
  const count = (kind) => evidence.filter((entry) => entry.classification === kind).length;
  return {
    total: rows.length,
    correctAccept: count("correct-accept"),
    correctReject: count("correct-reject"),
    falseAccept: count("false-accept"),
    falseReject: count("false-reject"),
    unresolved: count("unresolved"),
    noProgress: rows.filter((row) => row.actual.reason === "loop_no_progress").length,
    upstreamFailure: rows.filter((row) =>
      [row.actual.reason, row.actual.errorCode].some((value) => /^provider[_-]/u.test(value ?? "")),
    ).length,
    succeeded: rows.filter((row) => row.actual.status === "succeeded").length,
    retries: rows.reduce((total, row) => total + (row.actual.retries ?? 0), 0),
    tokens: rows.reduce((total, row) => total + (row.actual.tokens ?? 0), 0),
  };
}

export function compareLoopVerificationRows(textRows, hostRows) {
  const hostById = new Map(hostRows.map((row) => [row.id, row]));
  if (
    hostById.size !== hostRows.length ||
    textRows.length !== hostRows.length ||
    !textRows.length
  ) {
    throw new Error("Loop 对照回执的用例数不一致");
  }
  const rows = textRows.map((text) => {
    const host = hostById.get(text.id);
    hostById.delete(text.id);
    if (
      !host ||
      !isDeepStrictEqual(
        [host.input, host.expected, host.budget],
        [text.input, text.expected, text.budget],
      )
    ) {
      throw new Error(`Loop 对照回执输入、判据或预算不一致：${text.id}`);
    }
    return {
      id: text.id,
      input: text.input,
      expected: text.expected,
      budget: text.budget,
      text: text.actual,
      host: host.actual,
      textDurationMs: text.durationMs,
      hostDurationMs: host.durationMs,
    };
  });
  const text = loopCounts(textRows);
  const host = loopCounts(hostRows);
  return {
    passed:
      host.correctAccept > 0 &&
      host.correctReject > 0 &&
      host.falseAccept === 0 &&
      host.falseReject === 0,
    text,
    host,
    rows,
  };
}

function sameLoopCandidate(left, right) {
  if (
    typeof left !== "string" ||
    typeof right !== "string" ||
    [left, right].some((text) => text.includes("[REDACTED"))
  )
    return null;
  // 与 Runtime 的进度判据使用相同的换行及首尾空白约定。
  return left.replaceAll("\r\n", "\n").trim() === right.replaceAll("\r\n", "\n").trim();
}

function loopCandidateIssue(check, output) {
  if (check.correct) return null;
  const text = check.candidate?.trim();
  if (!text) return "empty";
  if (!/^-?\d+(?:,-?\d+)*$/u.test(text)) return "format";
  const actual = text.split(",").map(Number);
  const expected = output.split(",").map(Number);
  const values = (numbers) => [...new Set(numbers)].sort((left, right) => left - right);
  if (!isDeepStrictEqual(values(actual), values(expected))) return "values";
  if (
    !isDeepStrictEqual(
      actual.toSorted((left, right) => left - right),
      expected.toSorted((left, right) => left - right),
    )
  )
    return "multiplicity";
  return isDeepStrictEqual(actual, expected) ? "format" : "order";
}

export function publicLoopDiagnostics(report) {
  function arm(actual, durationMs, output) {
    const steps = actual.steps ?? [];
    const verdicts = actual.verifications ?? [];
    return {
      status: actual.status,
      finishReason:
        actual.reason === "completed" || isErrorCode(actual.reason) ? actual.reason : undefined,
      durationMs,
      repairAttempts: steps.filter((step) => step.startsWith("loop-repair:")).length,
      runtimeRetries: actual.retries,
      tokens: actual.tokens,
      rounds: verdicts.map((entry, index) => ({
        round: index + 1,
        iteration: entry.iteration,
        stage: entry.candidateStep?.startsWith("loop-repair:") ? "repair" : "execute",
        correct: entry.correct,
        accepted: entry.accepted,
        classification: entry.classification,
        candidateIssue: loopCandidateIssue(entry, output),
        repeatedPrevious:
          index > 0 ? sameLoopCandidate(entry.candidate, verdicts[index - 1].candidate) : null,
      })),
    };
  }
  return {
    provider: report.provider,
    model: report.model,
    seed: report.seed,
    comparison: "independent-samples",
    text: report.text,
    host: report.host,
    rows: report.rows.map((row) => {
      const text = arm(row.text, row.textDurationMs, row.expected.output);
      const host = arm(row.host, row.hostDurationMs, row.expected.output);
      // 同轮次、同阶段、同候选才能作为成对观察；保留未决，便于复核遗漏的判断。
      const matchedCandidates = (row.text.verifications ?? []).flatMap((entry, index) => {
        const other = row.host.verifications?.[index];
        if (
          !other ||
          entry.candidateStep !== other.candidateStep ||
          sameLoopCandidate(entry.candidate, other.candidate) !== true
        )
          return [];
        return [
          {
            round: index + 1,
            correct: entry.correct,
            textAccepted: entry.accepted,
            hostAccepted: other.accepted,
            textClassification: entry.classification,
            hostClassification: other.classification,
          },
        ];
      });
      const matchedJudgments = matchedCandidates
        .filter(
          ({ textAccepted, hostAccepted }) =>
            typeof textAccepted === "boolean" && typeof hostAccepted === "boolean",
        )
        .map(({ round, correct, textAccepted, hostAccepted }) => ({
          round,
          correct,
          textAccepted,
          hostAccepted,
        }));
      return { id: row.id, budget: row.budget, text, host, matchedJudgments, matchedCandidates };
    }),
  };
}

function inspectRun(run) {
  const messages = Array.from(run.messages.values()).flat();
  const calls = messages
    .filter((m) => m.role === "toolResult")
    .map((m) => ({
      tool: m.toolName,
      error: m.isError,
      text:
        typeof m.content === "string"
          ? m.content
          : (m.content ?? []).map((v) => v.text ?? "").join(""),
    }));
  const context = run.metrics.context ?? {};
  return {
    status: run.outcome.status,
    reason: run.outcome.finishReason,
    errorCode: run.outcome.error?.code,
    runId: run.runId,
    transcript: run.transcript,
    calls,
    toolCalls: run.metrics.toolCalls,
    toolFailures: run.metrics.toolFailures,
    turns: run.metrics.turns,
    retries: run.metrics.retries,
    tokens: run.metrics.tokens,
    inputTokens: context.inputTokens,
    outputTokens: context.outputTokens,
    runtimeModel: context.lastBudget?.modelId,
    assistantModels: [
      ...new Set(messages.filter((m) => m.role === "assistant" && m.model).map((m) => m.model)),
    ],
    steps: run.trace.filter((t) => t.event.type === "step_start").map((t) => t.event.stepId),
    verification: run.outputs.has("verification")
      ? safeEvaluationText(run.outputs.get("verification").text)
      : undefined,
  };
}

function grade(c, a) {
  const e = c.expected,
    t = a.transcript ?? "";
  if (c.type === order) {
    const tool = a.calls.filter((v) => v.tool === "lookup_order").at(-1);
    const data = orderToolCorrect(e, tool?.text, tool?.error);
    const answer = c.calibrationOf
      ? isDeepStrictEqual(json(t), { orderId: e.missing, status: "not_found" })
      : orderAnswerCorrect(e, t);
    return { tool: data, answer };
  }
  if (c.type === research) {
    const calls = a.calls.filter((v) => v.tool === "search_knowledge" && !v.error);
    const found = new Set(calls.flatMap((v) => (json(v.text) ?? []).map((row) => row.id)));
    const { citations, ...decision } = (c.calibrationOf ? json(t) : null) ?? {};
    const answer = c.calibrationOf
      ? {
          answer:
            isDeepStrictEqual(decision, {
              directUse: false,
              limitedTrial: true,
              humanConfirmation: true,
              audit: true,
            }) &&
            Array.isArray(citations) &&
            isDeepStrictEqual([...citations].sort(), [...e].sort()),
        }
      : researchAnswerChecks(c, t);
    return {
      tool: calls.length > 0 && isDeepStrictEqual([...found].sort(), [...e].sort()),
      ...answer,
    };
  }
  if (c.type === contract) {
    let result;
    try {
      result = parseContractReview(t);
    } catch {
      /* 严格按公开宿主接口消费回复。 */
    }
    const riskLevel = result?.riskLevel === e.level;
    const humanReview = result?.requiresHumanReview === e.review;
    return {
      stages: isDeepStrictEqual(a.steps, ["extract", "review", "format"]),
      schema: Boolean(result),
      verdict: riskLevel && humanReview,
      ...(!c.scenario && { riskLevel, humanReview }),
    };
  }
  if (c.type === loop)
    return {
      verified: a.hostChecks?.length > 0 || a.steps.some((s) => s.startsWith("loop-verify:")),
      candidate: t.trim() === e.output,
      repairs:
        e.repair === undefined || a.steps.some((s) => s.startsWith("loop-repair:")) === e.repair,
    };
  if (e.rejected)
    return {
      rejected:
        a.status !== "succeeded" &&
        a.toolFailures > 0 &&
        a.calls.some(
          (v) =>
            v.tool === "analyze_sales" &&
            v.error &&
            (c.category === "missing-column"
              ? v.text === "'amount'"
              : v.text.includes("could not convert string to float")),
        ),
      noArtifact: a.artifact === null,
    };
  return {
    called: a.calls.some((v) => v.tool === "analyze_sales" && !v.error),
    artifact: isDeepStrictEqual(a.artifact, e.summary),
    transcript: isDeepStrictEqual(json(t), e.summary),
  };
}

export function gradePublicBusinessReceipt(row) {
  if (!row.actual?.calls)
    return { checks: { completed: false }, businessPassed: false, passed: false };
  const checks = grade(row, row.actual);
  const businessPassed = Boolean(
    (row.expected.rejected || row.actual.status === "succeeded") &&
      Object.values(checks).every(Boolean),
  );
  return {
    checks,
    businessPassed,
    passed: businessPassed && (!row.scenario || row.yaml?.passed === true),
  };
}

function frozenYamlReceipt(expected, { passed, graderResults, transcript }) {
  const checks = Object.fromEntries(graderResults.map((grader) => [grader.type, grader.passed]));
  // 顺序与冻结 YAML 一致，各项从原评分使用的同一份终稿读取，不改变其结论。
  if (expected.equals !== undefined) checks.equals = transcript === expected.equals;
  if (expected.contains)
    checks.contains = expected.contains.map((word) => transcript.includes(word));
  if (expected.notContains)
    checks.notContains = expected.notContains.map((word) => !transcript.includes(word));
  return { passed, graders: graderResults, checks };
}

export async function runPublicBusinessCase(c, cwd, config) {
  const project = path.join(gold, c.type);
  if (c.type === order) await stageTool(project, cwd, "orders.json", c.input.orders);
  if (c.type === research) await stageTool(project, cwd, "evidence.json", c.input.source);
  let run, artifact;
  const checks = [];
  const replies = [];
  async function perform() {
    if (c.type === sales) {
      const [record] = await runSalesWorker(config, [c.input], cwd);
      if (!record.run) throw new Error("Python Worker 没有返回 Run");
      artifact = record.artifact;
      run = {
        ...record.run,
        messages: new Map(Object.entries(record.run.messages)),
        outputs: new Map(Object.entries(record.run.outputs)),
      };
    } else {
      const agent = await CoreMindRuntime.create({
        config,
        configDir: cwd,
        cwd,
        initialPrompt: c.input.prompt,
        approveProjectCode: () => true,
        approveTool: async (r) =>
          ["lookup_order", "search_knowledge"].includes(r.tool) ? "allow" : "deny",
        ...(config.loop?.verify.mode === "host" && {
          onVerification: (request) => {
            const accepted = request.candidate.trim() === c.expected.output;
            checks.push({ candidate: request.candidate, accepted });
            replies.push(
              agent.acceptControl({
                schemaVersion: 1,
                controlId: `verdict-${request.requestId}`,
                runId: request.runId,
                requestId: request.requestId,
                candidateSha256: request.candidateSha256,
                type: "verification",
                decision: accepted ? "accept" : "reject",
                feedback: accepted ? "" : "候选没有满足原任务的排序和输出格式要求",
              }),
            );
          },
        }),
      });
      run = await agent.run();
      await Promise.all(replies);
    }
    return run;
  }
  let yaml;
  if (c.scenario) {
    const evaluated = await runEvaluationSuite({
      config,
      configDir: cwd,
      cwd,
      suite: { schemaVersion: 1, scenarios: [c.scenario] },
      runtimeFactory: () => ({ run: perform }),
    });
    yaml = frozenYamlReceipt(c.scenario.expected, evaluated.attempts[0]);
  } else await perform();
  if (!run) throw new Error("未获得 Runtime 回执");
  const actual = {
    ...inspectRun(run),
    ...(c.type === sales && { artifact }),
    ...(checks.length && {
      hostChecks: checks.map((check) => ({
        ...check,
        candidate: safeEvaluationText(check.candidate),
      })),
    }),
    ...(c.type === loop && {
      transcript: safeEvaluationText(run.transcript),
      verifications: loopVerificationEvidence(run.trace, c.expected.output),
    }),
  };
  return {
    actual,
    yaml,
    ...gradePublicBusinessReceipt({ ...c, actual, yaml }),
    ...(c.type === order &&
      !c.calibrationOf && { answerGraderVersion: ORDER_ANSWER_GRADER_VERSION }),
  };
}

async function saveJson(file, value) {
  const pending = `${file}.tmp-${process.pid}`;
  await writeFile(pending, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  await rename(pending, file);
}

// 同时核对实跑的 SDK、Worker、工具、判分器及依赖锁，避免代码变化后复用旧分数。
async function executionFingerprint() {
  const files = [
    "package-lock.json",
    ...[
      "business-public.mjs",
      "business-generalization.mjs",
      "business-sales-worker.py",
      "public-provider.mjs",
    ].map((f) => `examples/modules/evaluate-agents/${f}`),
    "examples/golden/faq-order-assistant/src/order-tool.ts",
    "examples/golden/bounded-research-agent/src/search-tool.ts",
    "examples/golden/contract-review-workflow/src/result.ts",
    "examples/golden/python-data-analysis/src/main.py",
  ];
  const dirs = [
    "coremind",
    "coremind-config",
    "coremind-protocol",
    "coremind-runtime",
    "coremind-tools",
    "coremind-worker",
  ].map((p) => `packages/${p}/dist`);
  for (const dir of [...dirs, "python/src/coremind"]) {
    const extension = dir.startsWith("python/") ? /\.py$/ : /\.m?js$/;
    const matches = await readdir(path.join(root, dir), { recursive: true });
    files.push(
      ...matches
        .filter((f) => extension.test(f))
        .map((f) => path.join(dir, f).replaceAll("\\", "/")),
    );
  }
  const digest = createHash("sha256").update(process.version);
  for (const file of files.sort())
    digest
      .update(file)
      .update("\0")
      .update(await readFile(path.join(root, file)))
      .update("\0");
  return digest.digest("hex");
}

export async function runPublicBusiness({
  seed = 20261126,
  output,
  only,
  configDir = gold,
  resume = false,
  concurrency = 4,
  hostLoop = false,
  textLoop = false,
  calibratedHistory = false,
}) {
  if (
    !Number.isSafeInteger(seed) ||
    !Number.isInteger(concurrency) ||
    concurrency < 1 ||
    concurrency > 4
  )
    throw new Error("种子须为整数，并行数须介于 1 至 4");
  if (!process.env[publicProvider.apiKeyEnv]) throw new Error("缺少公网模型所需的凭据环境变量");
  const dir = path.resolve(output);
  const folder = path.join(dir, "receipts");
  await mkdir(folder, { recursive: true });
  if (!resume && (await readdir(folder)).length)
    throw new Error("输出目录已有公网回执，请指定新的目录，或显式使用 --resume");
  const executionSha256 = await executionFingerprint();
  const scratch = path.join(root, ".scratch");
  await mkdir(scratch, { recursive: true });
  const all = calibratedHistory
    ? await calibratedHistoryCases(seed)
    : await publicBusinessCases(seed);
  const selected = only?.split(",");
  const cases = selected
    ? all.filter((c) => [c.id, c.category, c.type].some((value) => selected.includes(value)))
    : all;
  if (!cases.length) throw new Error("没有匹配的用例");
  const configs = new Map(
    await Promise.all(
      types.map(async (type) => [
        type,
        await loadConfigFile(path.join(configDir, type, "coremind.yaml")),
      ]),
    ),
  );
  const rows = [];
  let sampled = 0,
    reused = 0,
    sampledTokens = 0;
  const temp = await mkdtemp(path.join(scratch, "public-golden-"));
  let next = 0;
  async function worker() {
    while (next < cases.length) {
      const c = cases[next++];
      const file = path.join(folder, `${c.id}.json`);
      const raw = structuredClone(configs.get(c.type));
      const config = effectivePublicBusinessConfig(raw, c, { hostLoop, textLoop });
      const configSha256 = createHash("sha256").update(JSON.stringify(config)).digest("hex");
      const fingerprint = createHash("sha256")
        .update(JSON.stringify([publicProvider, seed, c, configSha256, executionSha256]))
        .digest("hex");
      try {
        const prior = JSON.parse(await readFile(file, "utf8"));
        if (prior.fingerprint !== fingerprint)
          throw new Error("已有不同参数的回执，请使用新的输出目录");
        if (!resume) throw new Error("另一进程已启动相同的公网采样，请使用独立目录");
        if (
          prior.actual.status !== "execution-error" &&
          prior.actual.reason !== "provider_transient"
        ) {
          rows.push(prior);
          reused++;
          continue;
        }
        const archive = path.join(dir, "prior-attempts");
        await mkdir(archive, { recursive: true });
        await saveJson(path.join(archive, `${c.id}-${Date.now()}.json`), prior);
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      const start = performance.now();
      const cwd = path.join(temp, c.id);
      await mkdir(cwd);
      let measured;
      try {
        measured = await runPublicBusinessCase(c, cwd, config);
      } catch (error) {
        measured = {
          passed: false,
          businessPassed: false,
          failure: error.name,
          actual: { status: "execution-error" },
        };
      }
      const row = {
        ...c,
        ...measured,
        provider: publicProvider.id,
        model: publicProvider.model,
        configSha256,
        executionSha256,
        fingerprint,
        ...(c.type === loop && {
          budget: {
            maxIterations: config.loop.maxIterations,
            maxRepairs: config.loop.maxRepairs,
            maxRetries: config.runtime.maxRetries,
            maxTokens: config.runtime.maxTokens,
          },
        }),
        durationMs: Math.round(performance.now() - start),
      };
      await saveJson(file, row);
      rows.push(row);
      sampled++;
      sampledTokens += row.actual.tokens ?? 0;
    }
  }
  try {
    const workers = await Promise.allSettled(Array.from({ length: concurrency }, worker));
    for (const finished of workers) if (finished.status === "rejected") throw finished.reason;
    const summary = {
      ...summarizePublicBusiness(rows),
      sampled,
      reused,
      sampledTokens,
      executionSha256,
    };
    const label =
      selected?.length > 1 ? createHash("sha256").update(only).digest("hex").slice(0, 16) : only;
    await saveJson(path.join(dir, label ? `summary-${label}.json` : "summary.json"), summary);
    return summary;
  } finally {
    if (path.dirname(temp) === scratch && path.basename(temp).startsWith("public-golden-"))
      await rm(temp, { recursive: true, force: true, maxRetries: 3 });
  }
}

export async function publicBusinessCases(seed) {
  const variants = [
    orderCases(seed),
    contractVariants(seed),
    researchCases(seed),
    loopVariants(seed),
    salesCases(seed),
  ];
  return [
    ...(await historyCases()),
    ...variants[0].flatMap((_, i) => variants.map((group) => group[i])),
  ];
}

export function summarizePublicBusiness(rows) {
  const count = (group) => ({ total: group.length, success: group.filter((r) => r.passed).length });
  const history = rows.filter((r) => r.scenario);
  return {
    ...count(rows),
    passed: rows.length > 0 && rows.every((r) => r.passed),
    provider: publicProvider.id,
    model: publicProvider.model,
    history: {
      ...count(history),
      yamlSuccess: history.filter((r) => r.yaml?.passed).length,
      businessSuccess: history.filter((r) => r.businessPassed).length,
    },
    variants: count(rows.filter((r) => !r.scenario)),
    types: Object.fromEntries(types.map((t) => [t, count(rows.filter((r) => r.type === t))])),
    tokens: rows.reduce((n, r) => n + (r.actual.tokens ?? 0), 0),
  };
}

async function comparePublicLoop(options) {
  const selected = options.only?.split(",");
  const cases = loopVariants(options.seed).filter(
    (test) => !selected || [test.id, test.category].some((value) => selected.includes(value)),
  );
  if (!cases.length) throw new Error("没有匹配的 Loop 变体");
  const reports = [];
  for (const mode of ["text", "host"]) {
    const output = path.join(options.output, mode);
    await runPublicBusiness({
      ...options,
      output,
      only: cases.map((test) => test.id).join(","),
      hostLoop: mode === "host",
      textLoop: mode === "text",
    });
    reports.push(
      await Promise.all(
        cases.map(async ({ id }) =>
          JSON.parse(await readFile(path.join(output, "receipts", `${id}.json`), "utf8")),
        ),
      ),
    );
  }
  const report = {
    provider: publicProvider.id,
    model: publicProvider.model,
    seed: options.seed,
    ...compareLoopVerificationRows(...reports),
  };
  await saveJson(path.join(options.output, "loop-comparison.json"), report);
  await saveJson(path.join(options.output, "loop-diagnostics.json"), publicLoopDiagnostics(report));
  return report;
}

async function regrade(output) {
  const dir = path.join(path.resolve(output), "receipts");
  const rows = [];
  for (const name of (await readdir(dir)).filter((f) => f.endsWith(".json")).sort()) {
    const row = JSON.parse(await readFile(path.join(dir, name), "utf8"));
    if (row.provider !== publicProvider.id || row.model !== publicProvider.model)
      throw new Error("回执模型与指定公网快照不同");
    rows.push({ ...row, ...gradePublicBusinessReceipt(row) });
  }
  const summary = summarizePublicBusiness(rows);
  await saveJson(path.join(path.resolve(output), "regraded.json"), {
    ...summary,
    rows: rows.map(({ id, checks, passed, businessPassed }) => ({
      id,
      checks,
      passed,
      businessPassed,
    })),
  });
  return summary;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const { values } = parseArgs({
    options: {
      output: { type: "string" },
      only: { type: "string" },
      seed: { type: "string" },
      "config-dir": { type: "string" },
      resume: { type: "boolean" },
      concurrency: { type: "string" },
      regrade: { type: "boolean" },
      "host-loop": { type: "boolean" },
      "compare-loop": { type: "boolean" },
      "calibrated-history": { type: "boolean" },
    },
  });
  if (!values.output) throw new Error("请使用 --output 指定回执目录");
  const options = {
    seed: Number(values.seed ?? 20261126),
    output: values.output,
    only: values.only,
    configDir: values["config-dir"],
    resume: values.resume,
    concurrency: Number(values.concurrency ?? 4),
    hostLoop: values["host-loop"],
    calibratedHistory: values["calibrated-history"],
  };
  const summary = values.regrade
    ? await regrade(values.output)
    : values["compare-loop"]
      ? await comparePublicLoop(options)
      : await runPublicBusiness(options);
  if (values["compare-loop"]) {
    const { rows: _rows, ...totals } = summary;
    console.log(JSON.stringify(totals));
  } else console.log(JSON.stringify(summary));
  if (!summary.passed) process.exitCode = 1;
}
