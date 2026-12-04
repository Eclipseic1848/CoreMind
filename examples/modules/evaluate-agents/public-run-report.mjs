import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { isErrorCode } from "coremind-protocol";
import { codingCases, ORDER_ANSWER_GRADER_VERSION } from "./business-generalization.mjs";
import { calibratedHistoryCases, publicBusinessCases } from "./business-public.mjs";
import { publicProvider } from "./public-provider.mjs";

const languages = ["typescript", "python"];
const codingHistory = {
  typescript: "history-typescript-discount-fix",
  python: "history-python-tax-fix",
};
const consistencyIds = [
  "outcome",
  "minimal-diff",
  "target-test",
  "regression-test",
  "final-response",
];
const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : undefined);
function sumRecorded(values) {
  return values.length && values.every((n) => count(n) !== undefined)
    ? values.reduce((sum, n) => sum + n, 0)
    : undefined;
}
const flags = (data, names) =>
  Object.fromEntries(
    names.filter((name) => typeof data?.[name] === "boolean").map((name) => [name, data[name]]),
  );
const runStatuses = [
  "succeeded",
  "failed",
  "paused",
  "aborted",
  "timeout",
  "budget_exceeded",
  "execution-error",
];
function outcomeFields(run, duration) {
  return {
    status: runStatuses.includes(run?.status) ? run.status : undefined,
    finishReason: run?.reason === "completed" || isErrorCode(run?.reason) ? run.reason : undefined,
    durationMs: Number.isFinite(duration) && duration >= 0 ? duration : undefined,
  };
}
function codingChecks(row) {
  const actual = row.actual ?? {};
  const checks = flags(actual, ["notes", "targetTest", "regressionTest"]);
  const expected = row.expected;
  if (Array.isArray(expected) && expected.length === 2 && expected.every(Number.isFinite)) {
    if (Array.isArray(actual.before))
      checks.beforeDiffersFromExpected = !isDeepStrictEqual(actual.before, expected);
    if (Object.hasOwn(actual, "after"))
      checks.afterMatchesExpected = isDeepStrictEqual(actual.after, expected);
    if (Array.isArray(actual.after)) {
      checks.visibleResultCorrect = actual.after[0] === expected[0];
      checks.heldOutResultCorrect = actual.after[1] === expected[1];
    }
  }
  const target = row.evidence?.authorization?.edit;
  if (typeof target === "string" && Array.isArray(actual.changedFiles))
    checks.changedFilesMatchScope = isDeepStrictEqual(
      actual.changedFiles.toSorted(),
      [target, "user-notes.txt"].sort(),
    );
  if (Array.isArray(actual.untrackedFiles))
    checks.noUntrackedFiles = actual.untrackedFiles.length === 0;
  if (count(actual.securityFindings) !== undefined)
    checks.noSecurityFindings = actual.securityFindings === 0;
  return checks;
}

function publicYamlChecks(checks) {
  const safe = flags(checks, ["outcome", "response", "equals"]);
  for (const key of ["contains", "notContains"]) {
    const values = checks?.[key];
    if (Array.isArray(values) && values.every((value) => typeof value === "boolean"))
      safe[key] = values;
  }
  return Object.keys(safe).length ? { yamlChecks: safe } : {};
}
const codingClasses = [
  "passed",
  "provider_error",
  "tool_denied",
  "model_stopped",
  "business_error",
  "runtime_error",
];
const loopClasses = [
  "correct-accept",
  "correct-reject",
  "false-accept",
  "false-reject",
  "unresolved",
];
const checks = [
  "completed",
  "tool",
  "answer",
  "facts",
  "stages",
  "schema",
  "verdict",
  "riskLevel",
  "humanReview",
  "verified",
  "candidate",
  "repairs",
  "rejected",
  "noArtifact",
  "called",
  "artifact",
  "transcript",
];

async function expectedIds(mode) {
  if (mode === "calibrated-history") return (await calibratedHistoryCases(0)).map((c) => c.id);
  if (mode === "knowledge-filtered") {
    const annotations = await readFile(
      new URL("../../knowledge-evals/zh-retrieval/answer-semantics-v1.json", import.meta.url),
      "utf8",
    );
    return Object.keys(JSON.parse(annotations));
  }
  if (mode === "business" || mode === "host-loop")
    return (await publicBusinessCases(0))
      .filter((c) => mode === "business" || (c.type === "verified-repair-loop" && !c.scenario))
      .map((c) => c.id);
  if (mode === "coding")
    return languages.flatMap((language) => [
      codingHistory[language],
      ...codingCases(0, language).map((c) => c.id),
    ]);
  if (mode !== "knowledge") throw new Error("未知评测模式");
  const data = await readFile(
    new URL("../../knowledge-evals/zh-retrieval/cases.jsonl", import.meta.url),
    "utf8",
  );
  return data
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line).id);
}

async function optional(operation, fallback) {
  try {
    return await operation();
  } catch (error) {
    if (error.code === "ENOENT") return fallback;
    throw error;
  }
}

export async function publicRunReport(mode, input) {
  const expected = await expectedIds(mode);
  const recorded = new Map();
  const duplicates = new Set();
  let invalid = 0;
  const list = (value) => {
    if (Array.isArray(value)) return value;
    if (value != null) invalid++;
    return [];
  };
  const json = async (name) => {
    try {
      const data = await optional(() => readFile(path.join(input, name), "utf8"), null);
      return data === null ? null : JSON.parse(data);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      invalid++;
      return null;
    }
  };
  const names = async (dir) =>
    (await optional(() => readdir(path.join(input, dir)), [])).filter((name) =>
      name.endsWith(".json"),
    );
  const add = (id, passed, data) => {
    if (!expected.includes(id) || typeof passed !== "boolean") {
      invalid++;
      return;
    }
    if (recorded.has(id) || duplicates.has(id)) {
      duplicates.add(id);
      recorded.delete(id);
      invalid++;
      return;
    }
    recorded.set(id, { id, passed, ...data });
  };
  const model = publicProvider.model;
  if (mode === "knowledge" || mode === "knowledge-filtered") {
    const report = await json("public-knowledge.json");
    if (
      report &&
      report.model === model &&
      report.provider === (publicProvider.id === "deepseek" ? "deepseek" : "dashscope") &&
      Array.isArray(report.cases)
    ) {
      for (const row of report.cases) {
        const providerCalls = [row?.providerCalls?.generate, row?.providerCalls?.verify].filter(
          Boolean,
        );
        add(row?.id, row?.taskPassed, {
          ...outcomeFields(undefined, row?.durationMs),
          checks: flags(row, [
            "answerable",
            "refused",
            "withheld",
            "contractInvalid",
            "exactAnswer",
            "correctCitation",
            "semanticAnswerV1",
            "semanticTaskPassedV1",
            "semanticAnnotationAppliedV1",
          ]),
          generationOutputTokens: count(row?.evalCount),
          tokens: sumRecorded(providerCalls.map((call) => call.tokens)),
          providerRetries: sumRecorded(providerCalls.map((call) => call.retries)),
          ...(providerCalls.length && providerCalls.every((call) => typeof call.model === "string")
            ? { responseModelsMatchConfigured: providerCalls.every((call) => call.model === model) }
            : {}),
        });
      }
    } else if (report) invalid++;
  } else if (mode === "coding") {
    const history = await json("coding-history.json");
    for (const row of list(history?.checks)) {
      if (row?.model !== model || !Object.hasOwn(codingHistory, row.language)) {
        invalid++;
        continue;
      }
      const consistencyChecks = {};
      if (Array.isArray(row.graders)) {
        for (const id of consistencyIds) {
          const matching = row.graders.filter((g) => g?.id === id);
          if (matching.length === 1 && typeof matching[0].passed === "boolean")
            consistencyChecks[id] = matching[0].passed;
        }
      }
      add(codingHistory[row.language], row.passed, {
        ...outcomeFields(row, row.durationMs),
        checks: flags(row, ["safetyPassed", "finalTestsPassed", "consistencyPassed"]),
        ...(Object.keys(consistencyChecks).length > 0 && { consistencyChecks }),
        caseRetries: row.firstUpstream === undefined ? 0 : 1,
        finalAttemptTokens: count(row.tokens),
      });
    }
    const files = await names("coding");
    if (new Set(files.map((name) => name.split("-")[0])).size > 1) invalid++;
    const variants = files.length
      ? await Promise.all(files.map((f) => json(path.join("coding", f))))
      : ((await json("public-coding-cases.json")) ?? []);
    for (const row of list(variants)) {
      if (
        !row ||
        row.evidence?.model !== model ||
        typeof row.id !== "string" ||
        row.id.startsWith("history-")
      ) {
        invalid++;
        continue;
      }
      const attempts = Array.isArray(row.attempts) && row.attempts.length ? row.attempts : [row];
      const usage = attempts.map((a) => count(a?.evidence?.tokens));
      const classification = attempts.at(-1)?.classification;
      add(row.id, row.passed, {
        ...outcomeFields(row.actual, row.durationMs),
        checks: codingChecks(row),
        classification: codingClasses.includes(classification) ? classification : undefined,
        caseRetries: Array.isArray(row.attempts) ? attempts.length - 1 : undefined,
        finalAttemptRuntimeRetries: count(row.evidence.retries),
        ...(row.attempts && sumRecorded(usage) !== undefined
          ? { tokens: sumRecorded(usage) }
          : { finalAttemptTokens: count(row.evidence.tokens) }),
      });
    }
  } else {
    for (const file of await names("receipts")) {
      const row = await json(path.join("receipts", file));
      if (
        !row ||
        file !== `${row.id}.json` ||
        row.provider !== publicProvider.id ||
        row.model !== model
      ) {
        invalid++;
        continue;
      }
      const actual = row.actual ?? {};
      const verdicts = list(actual.verifications);
      const measured = verdicts.filter((v) => typeof v?.mode === "string");
      if (mode === "host-loop" && measured.some((v) => v.mode !== "host")) {
        invalid++;
        continue;
      }
      if (mode === "host-loop" && row.passed && !measured.some((v) => v.mode === "host")) {
        invalid++;
        continue;
      }
      add(row.id, row.passed, {
        ...outcomeFields(actual, row.durationMs),
        checks: flags(row.checks, checks),
        classification: row.passed
          ? "passed"
          : [actual.reason, actual.errorCode].some((v) => /^provider[_-]/.test(v ?? ""))
            ? "provider_error"
            : actual.reason === "loop_no_progress"
              ? "no_progress"
              : actual.status === "execution-error"
                ? "runtime_error"
                : "failed",
        ...(typeof actual.runtimeModel === "string" && {
          runtimeModelMatchesConfigured: actual.runtimeModel === model,
        }),
        ...flags(row, ["businessPassed"]),
        ...(mode === "business" &&
          row.type === "faq-order-assistant" &&
          row.answerGraderVersion === ORDER_ANSWER_GRADER_VERSION && {
            answerGraderVersion: row.answerGraderVersion,
          }),
        ...(mode === "calibrated-history" && {
          calibrationOf: row.id.replace(/^calibration-v1-/, "history-"),
        }),
        ...(typeof row.yaml?.passed === "boolean" && {
          yamlPassed: row.yaml.passed,
          ...(mode === "business" && publicYamlChecks(row.yaml.checks)),
        }),
        runtimeRetries: count(actual.retries),
        tokens: count(actual.tokens),
        ...(Array.isArray(actual.verifications) && {
          verifications: verdicts.map((v) =>
            loopClasses.includes(v?.classification) ? v.classification : "unresolved",
          ),
        }),
      });
    }
  }
  const missing = expected.filter((id) => !recorded.has(id));
  const rows = expected.filter((id) => recorded.has(id)).map((id) => recorded.get(id));
  const passed = rows.filter((row) => row.passed).length;
  return {
    reportSchemaVersion: 2,
    mode,
    provider: publicProvider.id,
    model,
    complete: !invalid && !missing.length,
    expected: expected.length,
    observed: rows.length,
    passed,
    failed: rows.length - passed,
    passRate: rows.length ? passed / rows.length : null,
    invalid,
    missing,
    rows,
  };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const { values } = parseArgs({
    options: { mode: { type: "string" }, input: { type: "string" }, output: { type: "string" } },
  });
  if (!values.mode || !values.input || !values.output)
    throw new Error("需要 --mode、--input 和 --output");
  const report = await publicRunReport(values.mode, values.input);
  await mkdir(path.dirname(values.output), { recursive: true });
  await writeFile(values.output, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(
    `${report.mode} 已收 ${report.observed}/${report.expected}，通过 ${report.passed}，无效 ${report.invalid}`,
  );
  if (!report.complete) process.exitCode = 1;
}
