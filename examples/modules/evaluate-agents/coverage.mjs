// 验收清单独立于生成结果，遗漏整类样本时也能定位缺口。
const suiteTypes = {
  durable: ["durable/counter", "durable/alarm-demo", "durable/lookup", "durable/example"],
  workflow: [
    "workflow.prompt",
    "workflow.call",
    "workflow.parallel",
    "workflow.if",
    "workflow.switch",
    "loop",
  ],
  business: [
    "faq-order-assistant",
    "bounded-research-agent",
    "contract-review-workflow",
    "verified-repair-loop",
    "python-data-analysis",
    "typescript-defect",
    "python-defect",
  ],
  retrieval: ["knowledge.retrieval"],
};

export function coverageGaps(suite, rows) {
  const types = new Map(suiteTypes[suite].map((type) => [type, new Set()]));
  for (const { type, input } of rows) {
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
    types.get(type).add(key);
  }
  return Array.from(types, ([type, inputs]) => ({ type, distinctInputs: inputs.size })).filter(
    ({ distinctInputs }) => distinctInputs < 30,
  );
}
