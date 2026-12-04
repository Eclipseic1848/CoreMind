import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { compareCases, coverageGaps, readBaselineCases } from "./coverage.mjs";

const type = "knowledge.retrieval";
const categories = [
  "paraphrase",
  "scope-denied",
  "effective-date",
  "scope-and-date",
  "no-evidence",
  "withdrawn",
];
const rows = Array.from({ length: 30 }, (_, input) => ({
  type,
  input,
  category: categories[input % categories.length],
}));

test("读取基线先核对物理目录、历史题数和原件摘要，保留旧报告", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "coremind-baseline-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const base = path.join(dir, "original"),
    candidate = path.join(dir, "candidate");
  await mkdir(base);
  const report = path.join(base, "report.json"),
    cases = path.join(base, "workflow-cases.json");
  const old = [
    { id: "first", type: "example", category: "normal", input: 1, expected: 2, passed: true },
  ];
  const bytes = JSON.stringify(old);
  const summary = { seed: 31, suites: { workflow: { total: 1, success: 1 } } };
  await writeFile(report, JSON.stringify(summary), "utf8");
  await writeFile(cases, bytes, "utf8");
  const load = (output) => readBaselineCases(report, output, 31, ["workflow"]);
  const alias = path.join(dir, "alias");
  await symlink(base, alias, process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(load(alias), /目录/);
  assert.equal(await readFile(cases, "utf8"), bytes);
  assert.deepEqual((await load(candidate)).get("workflow"), old);
  await writeFile(cases, "[]", "utf8");
  await assert.rejects(load(candidate), /数量/);
  await writeFile(cases, JSON.stringify([{ ...old[0], passed: false }]), "utf8");
  await assert.rejects(load(candidate), /通过数/);
  summary.suites.workflow.casesSha256 = createHash("sha256").update(bytes).digest("hex");
  await writeFile(report, JSON.stringify(summary), "utf8");
  await writeFile(cases, bytes, "utf8");
  assert.deepEqual((await load(candidate)).get("workflow"), old);
  await writeFile(cases, JSON.stringify([{ ...old[0], expected: 99 }]), "utf8");
  await assert.rejects(load(candidate), /摘要/);
});

test("缺失整类、重复输入或不足三十条都不能满足覆盖门槛", () => {
  assert.deepEqual(coverageGaps("retrieval", []), [
    { type, distinctInputs: 0, missingCategories: categories },
  ]);
  assert.deepEqual(coverageGaps("retrieval", [...rows.slice(1), rows[1]]), [
    { type, distinctInputs: 29, missingCategories: [] },
  ]);
  assert.deepEqual(coverageGaps("retrieval", rows), []);
  assert.deepEqual(
    coverageGaps("retrieval", [
      { type, input: { a: 1, b: 2 } },
      { type, input: { b: 2, a: 1 } },
    ]),
    [{ type, distinctInputs: 1, missingCategories: categories }],
  );
  assert.throws(() => coverageGaps("retrieval", [{ type: "unexpected", input: 1 }]));
});

test("三十个不同输入仍须覆盖本类型承诺的场景", () => {
  const normalOnly = rows.map((row) => ({ ...row, category: "paraphrase" }));
  assert.deepEqual(coverageGaps("retrieval", normalOnly), [
    { type, distinctInputs: 30, missingCategories: categories.slice(1) },
  ]);
});

test("逐题比较保留原输入和预期，新增或修好的题不能抵消缺席、改题或退化", () => {
  const original = ["ok", "fixed", "missing", "changed", "changed-input", "regressed"].map(
    (id) => ({
      id,
      type: "example",
      category: "normal",
      input: { a: 1, b: 2 },
      expected: true,
      passed: id !== "fixed",
    }),
  );
  const current = original
    .filter((row) => row.id !== "missing")
    .map((row) => ({
      ...row,
      input: row.id === "changed-input" ? null : { b: 2, a: 1 },
      expected: row.id !== "changed",
      passed: row.id !== "regressed",
    }));
  current.push({ ...current[0], id: "extra" });
  assert.deepEqual(compareCases(original, current), {
    original: 6,
    originalPassed: 5,
    retainedPassed: 1,
    improved: ["fixed"],
    added: ["extra"],
    missing: ["missing"],
    changed: ["changed", "changed-input"],
    regressed: ["regressed"],
  });
  assert.throws(() => compareCases([...original, original[0]], current), /重复/);
});
