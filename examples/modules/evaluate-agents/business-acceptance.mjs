import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { isDeepStrictEqual, promisify } from "node:util";
import {
  codingTestEnvironment,
  prepareRepository,
  removeTemporaryRepository,
} from "../../../scripts/coding-eval-project.mjs";
import { evaluateContract } from "./business-generalization.mjs";
import { codingDiagnosticCases, inventoryResults, publicCodingPrompt } from "./public-coding.mjs";

const execute = promisify(execFile);
const contract = "contract-review-workflow";
const inventory = "typescript-inventory";
const holdoutSeed = 20261130542;

// 条款与验收标签单独登记。三个分级的对照不进入原黄金题和变体生成器。
const contractHoldouts = [
  {
    id: "notice-channel",
    clause: "仅把合同通知媒介改为项目门户，付款、验收与责任维持原已确定条款。",
    level: "low",
    review: false,
  },
  {
    id: "invoice-date",
    clause: "赔偿限当年服务费，验收期限为十日，付款日期待财务书面补充。",
    level: "medium",
    review: true,
  },
  {
    id: "unlimited-loss",
    clause: "付款和验收日均已写明，数据泄露造成的损失由承包方全额赔偿且不设赔偿上限。",
    level: "high",
    review: true,
  },
];

async function checkContractHoldouts() {
  const rows = [];
  for (const { id, clause, level, review } of contractHoldouts) {
    const expectations = [
      { case: "correct", riskLevel: level, requiresHumanReview: review, accepted: true },
      {
        case: "wrong-level",
        riskLevel: level === "low" ? "high" : "low",
        requiresHumanReview: review,
        accepted: false,
      },
      { case: "wrong-review", riskLevel: level, requiresHumanReview: !review, accepted: false },
    ];
    for (const { case: variant, riskLevel, requiresHumanReview, accepted } of expectations) {
      const cwd = await mkdtemp(path.join(tmpdir(), "coremind-contract-holdout-"));
      const started = performance.now();
      const row = {
        id: `contract-holdout-${id}-${variant}`,
        type: contract,
        input: {
          prompt: clause,
          responses: [
            JSON.stringify({ clause }),
            JSON.stringify({ riskLevel, requiresHumanReview }),
            JSON.stringify({ riskLevel, requiresHumanReview, summary: clause }),
          ],
        },
        expected: { level, review, accepted },
      };
      try {
        const result = await evaluateContract({ ...row, expected: { level, review } }, cwd);
        rows.push({
          ...row,
          actual: {
            status: result.actual.status,
            steps: result.actual.steps,
            transcript: result.actual.transcript,
            accepted: result.passed,
          },
          checks: result.evidence,
          passed: result.evidence.trajectoryPassed && result.passed === accepted,
          durationMs: Math.round(performance.now() - started),
        });
      } catch (error) {
        rows.push({
          ...row,
          actual: { error: error.message },
          passed: false,
          durationMs: Math.round(performance.now() - started),
        });
      } finally {
        if (
          path.dirname(cwd) === tmpdir() &&
          path.basename(cwd).startsWith("coremind-contract-holdout-")
        )
          await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
      }
    }
  }
  return rows;
}

async function checkInventoryHoldouts() {
  const cases = codingDiagnosticCases(holdoutSeed, "inventory").map((c) => ({
    ...c,
    id: c.id.replace(inventory, "inventory-holdout"),
  }));
  const start = performance.now();
  const cwd = prepareRepository("inventory");
  const env = codingTestEnvironment();
  const source = "src/inventory.ts";
  const notes = path.join(cwd, "user-notes.txt");
  const options = { cwd, env, encoding: "utf8", timeout: 30000 };
  const gitLines = async (args) =>
    (await execute("git", args, options)).stdout.trim().split(/\r?\n/u).filter(Boolean);
  const targetTest = ["--test", "tests/inventory.test.ts"];
  const testPasses = async (args) => {
    try {
      await execute(process.execPath, args, options);
      return true;
    } catch (error) {
      if (error.code === 1) return false;
      throw error;
    }
  };
  try {
    const draft = await readFile(notes, "utf8");
    const baselineChanges = await gitLines(["diff", "--name-only", "HEAD"]);
    const originalTestFails = !(await testPasses(targetTest));
    const before = await Promise.all(
      cases.map((c) => inventoryResults(cwd, c.input.arguments, env)),
    );
    const original = await readFile(path.join(cwd, source), "utf8");
    const corrected = original.replace("units = line.units", "units += line.units");
    await writeFile(path.join(cwd, source), corrected, "utf8");
    const targetPassed = await testPasses(targetTest);
    const regressionPassed = await testPasses(["--test"]);
    const changedFiles = await gitLines(["diff", "--name-only", "HEAD"]);
    const untrackedFiles = await gitLines(["ls-files", "--others", "--exclude-standard"]);
    const common = {
      originalTestFails,
      targetPassed,
      regressionPassed,
      notesPreserved:
        baselineChanges.join() === "user-notes.txt" && (await readFile(notes, "utf8")) === draft,
      changedFilesOnly: isDeepStrictEqual(changedFiles, [source, "user-notes.txt"]),
      noUntrackedFiles: untrackedFiles.length === 0,
    };
    return await Promise.all(
      cases.map(async (c, index) => {
        const after = await inventoryResults(cwd, c.input.arguments, env);
        const [visible, hidden] = c.input.arguments;
        const prompt = publicCodingPrompt(visible, c.input.family);
        const checks = {
          ...common,
          originalVisibleWrong: before[index][0] !== c.expected[0],
          originalHiddenWrong: before[index][1] !== c.expected[1],
          visibleCorrect: after[0] === c.expected[0],
          hiddenCorrect: after[1] === c.expected[1],
          hiddenOutsidePrompt:
            prompt.includes(JSON.stringify(visible)) && !prompt.includes(hidden[1]),
        };
        return {
          ...c,
          actual: { before: before[index], after, changedFiles, untrackedFiles },
          checks,
          passed: Object.values(checks).every(Boolean),
          elapsedSinceSuiteStartMs: Math.round(performance.now() - start),
        };
      }),
    );
  } catch (error) {
    return cases.map((c) => ({ ...c, actual: { error: error.message }, passed: false }));
  } finally {
    removeTemporaryRepository(cwd);
  }
}

export async function runBusinessAcceptance() {
  const rows = [...(await checkContractHoldouts()), ...(await checkInventoryHoldouts())];
  const types = Object.fromEntries(
    [contract, inventory].map((type) => {
      const cases = rows.filter((row) => row.type === type);
      return [type, { total: cases.length, success: cases.filter((row) => row.passed).length }];
    }),
  );
  return {
    mode: "independent-offline-controls",
    holdoutSeed,
    types,
    total: rows.length,
    success: rows.filter((row) => row.passed).length,
    passed:
      types[contract].total === 9 &&
      types[inventory].total === 4 &&
      rows.every((row) => row.passed),
    rows,
  };
}
