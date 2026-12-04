import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pricingEdit } from "../../coding-evals/_shared/mock-provider.mjs";
import { codingCases, evaluateCode } from "./business-generalization.mjs";

for (const language of ["typescript", "python"]) {
  test(`${language} 只修复目标函数内由两个参数相乘的返回式`, () => {
    const ts = language === "typescript";
    const helper = ts
      ? "export function multiply(base: number, rate: number): number {\n  return base * rate;\n}"
      : "def multiply(base: float, rate: float) -> float:\n    return base * rate";
    const signature = ts
      ? "export function finalPrice(base: number, rate: number): number {"
      : "def calculate_total(base: float, rate: float) -> float:";
    const body = `\n    return (\n        base * rate\n    )${ts ? ";\n}" : ""}`;
    const source = `${helper}\n\n${signature}${body}`;
    const edit = pricingEdit(language, source);
    assert.ok(edit);
    const fixed = source.replace(edit.oldText, edit.newText);
    assert.equal(
      fixed,
      helper +
        "\n\n" +
        signature +
        body.replace("base * rate", ts ? "base * (1 - rate)" : "base * (1 + rate)"),
    );
    assert.equal(pricingEdit(language, fixed), undefined);
    const swapped = signature + body.replace("base * rate", "rate * base");
    const reverse = pricingEdit(language, swapped);
    assert.equal(
      swapped.replace(reverse.oldText, reverse.newText),
      swapped.replace("rate * base", ts ? "(1 - rate) * base" : "(1 + rate) * base"),
    );
    assert.equal(
      pricingEdit(language, signature + body.replace("base * rate", "rate * rate")),
      undefined,
    );
    assert.equal(pricingEdit(language, helper), undefined);
  });
}

test("两组价格算对仍须通过独立回归，夹具终稿不能替代测试回执", async (t) => {
  const cwd = await mkdtemp(path.join(tmpdir(), "coremind-price-check-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await mkdir(path.join(cwd, "tests"));
  await writeFile(
    path.join(cwd, "tests", "extra.test.ts"),
    'import { test } from "node:test";\ntest("独立回归", () => { throw new Error("回归失败"); });\n',
    "utf8",
  );
  const sample = codingCases(20261130, "typescript")[0];
  const result = await evaluateCode(sample, cwd);
  assert.deepEqual(result.actual.after, sample.expected);
  assert.equal(result.actual.targetTest, true);
  assert.equal(result.actual.regressionTest, false);
  assert.equal(result.passed, false);
  assert.doesNotMatch(result.actual.transcript, /测试均已通过/u);
});
