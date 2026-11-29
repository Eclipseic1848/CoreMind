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
  assert.equal(
    gradeOrder("A-41 已退款，金额为 -29.9 元", { ...paid, status: "refunded", amount: -29.9 }),
    true,
  );
  assert.equal(gradeOrder("A-41 尚未付款，金额 299", { ...paid, status: "pending" }), true);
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
