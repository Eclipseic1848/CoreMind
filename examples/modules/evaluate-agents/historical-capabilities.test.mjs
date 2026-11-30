import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { inventoryLogs } from "./historical-capabilities.mjs";

test("历史盘点分别统计语法、结构和有效终态并保留原档", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "coremind-inventory-check-"));
  const serialize = (...rows) => `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
  const start = (runId) => ({
    version: 1,
    runId,
    sequence: 1,
    timestamp: "2026-11-30T00:00:00.000Z",
    kind: "start",
    payload: { configName: "fixture", initialPrompt: "历史提示-不得导出" },
  });
  const finish = (runId) => ({
    ...start(runId),
    sequence: 2,
    timestamp: "2026-11-30T00:00:01.000Z",
    kind: "finish",
    payload: { outcome: { status: "succeeded", finishReason: "completed" } },
  });
  const files = {
    "valid.jsonl": serialize(start("valid"), finish("valid")),
    "missing-id.jsonl": serialize(start(), finish()),
    "wrong-terminal.jsonl": serialize(start("wrong-terminal"), {
      ...finish("wrong-terminal"),
      payload: { outcome: { status: "succeeded" } },
    }),
    "tail.jsonl": `${serialize(start("tail"), finish("tail"))}{"kind":"event"`,
    "unfinished.jsonl": serialize(start("unfinished")),
  };
  t.after(async () => {
    for (const name of Object.keys(files)) await rm(path.join(directory, name), { force: true });
    await rmdir(directory);
  });
  for (const [name, text] of Object.entries(files)) {
    await writeFile(path.join(directory, name), text, "utf8");
  }

  const report = await inventoryLogs(directory);
  assert.deepEqual(
    [
      report.files,
      report.syntaxReadableFiles,
      report.syntaxErrorFiles,
      report.validFiles,
      report.invalidFiles,
      report.terminalFiles,
    ],
    [5, 4, 1, 2, 2, 1],
  );
  assert.deepEqual({ ...report.statusCounts }, { succeeded: 1, "no-finish": 1 });
  assert.equal(report.recordCount, 3);
  assert.deepEqual(report.wallTimeMs, { runs: 1, min: 1000, max: 1000, median: 1000, sum: 1000 });
  assert.equal(JSON.stringify(report).includes("历史提示-不得导出"), false);
  assert.deepEqual((await readdir(directory)).sort(), Object.keys(files).sort());
  for (const [name, text] of Object.entries(files)) {
    assert.equal(await readFile(path.join(directory, name), "utf8"), text);
  }
});
