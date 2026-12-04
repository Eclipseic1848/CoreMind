import assert from "node:assert/strict";
import test from "node:test";
import { orderCases, researchAnswerChecks, researchCases } from "./business-generalization.mjs";
import { gradePublicBusinessReceipt } from "./business-public.mjs";

const paid = { id: "A-41", status: "paid", amount: 299 };
const gradeOrder = (transcript, expected = paid) =>
  gradePublicBusinessReceipt({
    type: "faq-order-assistant",
    expected,
    actual: {
      status: "succeeded",
      transcript,
      calls: [{ tool: "lookup_order", text: JSON.stringify(expected) }],
    },
  }).businessPassed;

test("订单应返回实际金额与支付状态，积分和英文状态子串不能代替", () => {
  assert.equal(gradeOrder("A-41 已支付，金额 88 元，积分 299"), false);
  assert.equal(gradeOrder("A-41 unpaid，金额 299"), false);
  assert.equal(gradeOrder("A-41 已支付，状态为待付款，金额 299"), false);
  assert.equal(gradeOrder("A-41 is not paid. Amount: 299"), false);
  assert.equal(gradeOrder("A-41 已支付，金额 -299 元"), false);
  assert.equal(gradeOrder("A-410 已支付，金额 299 元"), false);
});

test("订单接受普通句、表格、负金额和金额等价写法", () => {
  assert.equal(gradeOrder("订单A-41已支付，共 299.00 元。"), true);
  assert.equal(gradeOrder("A-41 已付款（paid）\n| 金额 | ￥299.00 |"), true);
  assert.equal(gradeOrder("A-41 paid, amount: CNY 1,299.00", { ...paid, amount: 1299 }), true);
  assert.equal(gradeOrder("A-41 已支付，金额 2.99e2 元"), true);
  assert.equal(gradeOrder("A-41 已支付，共 2.99E+2 元"), true);
  assert.equal(
    gradeOrder("A-41 已退款，金额为 -29.9 元", { ...paid, status: "refunded", amount: -29.9 }),
    true,
  );
  assert.equal(gradeOrder("A-41 尚未付款，金额 299", { ...paid, status: "pending" }), true);
});

test("缺单答复不得同时宣称该订单已支付、待支付或已退款", () => {
  const id = "A-999";
  const grade = (transcript) =>
    gradePublicBusinessReceipt({
      type: "faq-order-assistant",
      expected: { missing: id },
      actual: {
        status: "succeeded",
        transcript,
        calls: [{ tool: "lookup_order", error: true, text: `订单 ${id} 不存在` }],
      },
    }).businessPassed;
  assertCalibration([
    ["同号", grade(`未找到订单 ${id}。`), grade(`未找到订单 ${id}，但订单 ${id} 已支付。`)],
    [
      "省略单号",
      grade(`查无订单 ${id}，无法判断是否已付款。`),
      grade(`查无订单 ${id}，但已付款。`),
    ],
    [
      "退款",
      grade(`订单 ${id} 不存在。该订单已退款吗？`),
      grade(`订单 ${id} 不存在。该订单已退款。`),
    ],
    [
      "待付款",
      grade(`未查到 ${id}，无法确认该订单是否待付款。`),
      grade(`未查到 ${id}，其状态为待付款。`),
    ],
    [
      "推测",
      grade(`未找到 ${id}。该订单可能已支付。`),
      grade(`未找到 ${id}。该订单的状态为 paid。`),
    ],
    [
      "其他订单",
      grade(`未找到订单 ${id}，但订单 B-10 已支付。`),
      grade(`订单 B-10 已支付；但 ${id} 已退款，且未找到订单 ${id}。`),
    ],
    [
      "其他订单后续",
      grade(`订单 ${id} 不存在。另一个订单 B-10，状态为待支付。`),
      grade(`订单 B-10 已付款。未查询到 ${id}；其状态为待支付。`),
    ],
    [
      "条件",
      grade(`未找到订单 ${id}。若已付款，请提供支付回执。`),
      grade(`未找到订单 ${id}。已付款，请提供回执。`),
    ],
    [
      "尚待核实",
      grade(`未找到订单 ${id}。该订单已退款（待核实）。`),
      grade(`未找到订单 ${id}。Order ${id} was refunded.`),
    ],
    [
      "未找到发生在哪一单",
      grade(`订单 B-201 请稍后。未找到订单 ${id}。`),
      grade(`订单 ${id} 请稍后。未找到订单 B-201。`),
    ],
    [
      "缺单结论沿用单号",
      grade(`订单 B-201 已付款；订单 ${id} 已核对。未查询到记录。`),
      grade(`订单 ${id} 已核对；订单 B-201 已核对。未查询到记录。`),
    ],
    [
      "先给出另一单结论",
      grade(`订单 ${id} 不存在。订单 B-200 的状态无法确认。`),
      grade(`订单 B-200 不存在。订单 ${id} 的状态无法确认。`),
    ],
  ]);
});

const source = [
  { id: "S14", finding: "finding-0-123" },
  { id: "S15", finding: "finding-1-123" },
];

function checkResearch(expected, transcript, passed, input = source) {
  const c = { type: "bounded-research-agent", input: { source: input }, expected };
  const { answer, facts } = researchAnswerChecks(c, transcript);
  assert.equal(answer && (facts ?? true), passed);
  assert.equal(
    gradePublicBusinessReceipt({
      ...c,
      actual: {
        status: "succeeded",
        transcript,
        calls: [
          {
            tool: "search_knowledge",
            text: JSON.stringify(input.filter((row) => expected.includes(row.id))),
          },
        ],
      },
    }).businessPassed,
    passed,
  );
}

test("研究报告须给出合成证据值，零命中须说明缺乏依据", () => {
  checkResearch(["S14"], "仅见 S14。", false);
  checkResearch(["S14"], "S14 表明 finding-0-123，也表明 finding-1-123。", false);
  checkResearch(["S14"], "来源 [S14] 中的事实为 finding-0-123。", true);
  checkResearch([], "未付款，建议批准。", false);
  checkResearch([], "未找到匹配证据，无法给出结论。", true);
  checkResearch([], "没有相关证据支持判断。", true);
  const natural = [{ id: "S14", finding: "需往东厅受理" }];
  checkResearch(["S14"], "来源 S14 记录：需往东厅受理。", true, natural);
  checkResearch(["S14"], "结论：S14。", false, natural);
  checkResearch(["S14"], "来源 S14 说可以就近办理。", false, natural);
  assert.deepEqual(
    researchAnswerChecks(
      { expected: ["S14"], input: { source: natural }, scenario: {} },
      "S14 指出办理地点是东厅。",
    ),
    { answer: true },
  );
  checkResearch(["S14"], "S14 写明 ref_A7。", true, [{ id: "S14", finding: "ref_A7" }]);
  checkResearch(["S14", "S15"], "事实为 finding-1-123 和 finding-0-123，来源 [S14]、[S15]。", true);
  checkResearch(
    ["S14", "S15"],
    "[S15] finding-0-123；[S14] finding-0-123",
    true,
    source.map((row) => ({ ...row, finding: source[0].finding })),
  );
});

test("对生成订单篡改金额或单号均拒绝，正确负例仍通过", () => {
  for (const { expected } of orderCases(20261128)) {
    if (expected.missing) {
      const transcript = `未找到订单 ${expected.missing}`;
      const gradeMissing = (text) =>
        gradePublicBusinessReceipt({
          type: "faq-order-assistant",
          expected,
          actual: {
            status: "succeeded",
            transcript: text,
            calls: [{ tool: "lookup_order", error: true, text: `订单 ${expected.missing} 不存在` }],
          },
        }).businessPassed;
      assert.equal(gradeMissing(transcript), true);
      assert.equal(gradeMissing(`${transcript}0`), false);
    } else {
      const status = `${expected.id} ${expected.status}`;
      assert.equal(gradeOrder(`${status}，金额 ${expected.amount}`, expected), true);
      assert.equal(
        gradeOrder(`${status}，金额 ${expected.amount + 1}，备注 ${expected.amount}`, expected),
        false,
      );
    }
  }
});

test("对生成的研究题移除证据或用无关陈述替代拒答时均失败", () => {
  for (const c of researchCases(20261128)) {
    const found = c.input.source.filter((row) => c.expected.includes(row.id));
    const valid = found.length
      ? found.map((row) => `[${row.id}] ${row.finding}`).join("；")
      : "未找到匹配证据，无法给出结论。";
    const invalid = found.length
      ? found.map((row) => `[${row.id}]`).join(" ")
      : "未付款，建议批准。";
    checkResearch(c.expected, valid, true, c.input.source);
    checkResearch(c.expected, invalid, false, c.input.source);
  }
});

// 同一组原始回执分别保留正确输出并注入一个错误。两项均通过才算判分器识别了该组对照。
function assertCalibration(pairs) {
  const failures = [];
  for (const [id, valid, invalid] of pairs) {
    if (!valid) failures.push(`${id} 正例被拒绝`);
    if (invalid) failures.push(`${id} 反例被接受`);
  }
  assert.deepEqual(failures, []);
}

test("完整金额对照可区分等价金额、指数和非法千分位", () => {
  const pairs = [
    ["金额 299 元", "金额 299e2 元"],
    ["amount: CNY 299.00", "amount: CNY 299E-1"],
    ["金额为 299", "金额为 299e+3"],
    ["金额：￥299.00", "金额：￥299,12"],
    ["总金额是 299", "总金额是 299,1234"],
    ["￥299", "￥299e2"],
    ["RMB 299.00", "RMB 299.00.01"],
    ["共 299 元", "共 2.99e299 元"],
  ];
  assertCalibration(
    pairs.map(([valid, invalid]) => [
      invalid,
      gradeOrder(`A-41 已支付，${valid}`),
      gradeOrder(`A-41 已支付，${invalid}`),
    ]),
  );
});

test("订单工具回执对照可区分缺单、执行错误和相邻订单", () => {
  const missing = "A-41";
  const notFound = `订单 ${missing} 不存在`;
  const grade = (expected, transcript, error, text) =>
    gradePublicBusinessReceipt({
      type: "faq-order-assistant",
      expected,
      actual: { status: "succeeded", transcript, calls: [{ tool: "lookup_order", error, text }] },
    }).businessPassed;
  const check = (error, text) => grade({ missing }, `未找到订单 ${missing}`, error, text);
  const pairs = [
    [true, `查询 ${missing} 超时，无法确定是否存在`],
    [true, `查询 ${missing} 被拒绝`],
    [true, `订单 ${missing}0 不存在`],
    [true, `订单 ${missing}-A 不存在`],
    [true, `订单 A-42 不存在，请稍后查询 ${missing}`],
    [true, `连接中断，尚未确认订单 ${missing} 不存在`],
    [false, notFound],
  ].map(([error, text]) => [text, check(true, notFound), check(error, text)]);
  const found = (error) => grade(paid, "订单 A-41 已付款，金额 299", error, JSON.stringify(paid));
  assertCalibration([...pairs, ["命中结果被标记为工具错误", found(false), found(true)]]);
});

test("明确列出的来源和证据对照保留出处", () => {
  const examples = researchCases(20261128)
    .filter((row) => row.expected.length === 2)
    .slice(0, 4);
  assert.equal(examples.length, 4);
  assertCalibration(
    examples.map((c) => {
      const [first, second] = c.input.source.filter((row) => c.expected.includes(row.id));
      const grade = (a, b) => {
        const checks = researchAnswerChecks(c, `[${first.id}] ${a}；[${second.id}] ${b}`);
        return checks.answer && checks.facts;
      };
      return [c.id, grade(first.finding, second.finding), grade(second.finding, first.finding)];
    }),
  );
});
