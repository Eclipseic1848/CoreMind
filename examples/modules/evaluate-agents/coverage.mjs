import { isDeepStrictEqual } from "node:util";

// 验收清单独立于生成结果，遗漏整类样本时也能定位缺口。
const durable = ["boundary", "composition", "schema", "missing", "constraint", "wrong-type"];
const workflow = [
  "normal",
  "boundary",
  "composition",
  "extra",
  "adversarial",
  "missing",
  "wrong-type",
  "constraint",
];
const coding = [
  "original-shape",
  "surrounding-code",
  "renamed-parameter",
  "parenthesized",
  "split-expression",
];
const requiredCategories = {
  durable: {
    "durable/counter": durable,
    "durable/alarm-demo": durable,
    "durable/lookup": [...durable, "literal-input"],
    "durable/example": durable,
  },
  workflow: {
    "workflow.prompt": workflow,
    "workflow.call": workflow,
    "workflow.parallel": workflow,
    "workflow.if": workflow,
    "workflow.switch": workflow,
    loop: workflow,
  },
  business: {
    "faq-order-assistant": [
      "historical-id",
      "zero",
      "decimal",
      "new-missing",
      "unicode-id",
      "distractor",
    ],
    "bounded-research-agent": ["reference-pair", "one-hit", "no-hit", "empty-query", "distractor"],
    "contract-review-workflow": [
      "low-risk",
      "medium-risk",
      "mixed-clauses",
      "known-risk",
      "extra-field",
      "missing-field",
      "wrong-enum",
      "wrong-type",
    ],
    "verified-repair-loop": ["first-pass", "repair", "exhausted", "pause", "near-pass"],
    "python-data-analysis": [
      "normal",
      "refund",
      "empty",
      "extra-column",
      "missing-column",
      "wrong-type",
      "invalid-second-row",
    ],
    "typescript-defect": coding,
    "python-defect": coding,
  },
  retrieval: {
    "knowledge.retrieval": [
      "paraphrase",
      "scope-denied",
      "effective-date",
      "scope-and-date",
      "no-evidence",
      "withdrawn",
    ],
  },
};

export function coverageGaps(suite, rows) {
  const types = new Map(
    Object.entries(requiredCategories[suite]).map(([type, required]) => [
      type,
      { inputs: new Set(), missing: new Set(required) },
    ]),
  );
  for (const { type, input, category } of rows) {
    if (!types.has(type)) throw new Error(`套件 ${suite} 出现未登记类型：${type}`);
    const key = JSON.stringify(input, (_, value) =>
      value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(
            Object.keys(value)
              .sort()
              .map((name) => [name, value[name]]),
          )
        : value,
    );
    const { inputs, missing } = types.get(type);
    inputs.add(key);
    missing.delete(category);
  }
  const gaps = [];
  for (const [type, { inputs, missing }] of types) {
    if (inputs.size < 30 || missing.size) {
      gaps.push({ type, distinctInputs: inputs.size, missingCategories: [...missing] });
    }
  }
  return gaps;
}

export function compareCases(previous, current) {
  if (!Array.isArray(previous) || !previous.length) throw new Error("基线没有可对照的用例");
  const byId = new Map(current.map((row) => [row.id, row]));
  const seen = new Set();
  const result = {
    original: previous.length,
    originalPassed: previous.filter((row) => row.passed === true).length,
    retainedPassed: 0,
    improved: [],
    added: [],
    missing: [],
    changed: [],
    regressed: [],
  };
  for (const row of previous) {
    if (
      typeof row.id !== "string" ||
      !row.id ||
      seen.has(row.id) ||
      typeof row.passed !== "boolean"
    ) {
      throw new Error("基线用例编号重复或回执无效");
    }
    seen.add(row.id);
    const next = byId.get(row.id);
    if (!next) result.missing.push(row.id);
    else if (
      ["type", "category", "input", "expected"].some(
        (key) => !isDeepStrictEqual(row[key], next[key]),
      )
    )
      result.changed.push(row.id);
    else if (row.passed && !next.passed) result.regressed.push(row.id);
    else if (row.passed) result.retainedPassed++;
    else if (next.passed) result.improved.push(row.id);
  }
  result.added = current.filter((row) => !seen.has(row.id)).map((row) => row.id);
  return result;
}
