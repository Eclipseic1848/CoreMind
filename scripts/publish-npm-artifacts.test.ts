import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  createNpmPublishPlan,
  decideExistingNpmArtifact,
  npmTarballIntegrity,
} from "./publish-npm-artifacts.mjs";

const packageNames = [
  "coremind-cli",
  "coremind-worker",
  "coremind-ai",
  "coremind-runtime",
  "coremind-templates",
  "coremind-tools",
  "coremind-protocol",
  "coremind-config",
];

describe("npm 发布顺序", () => {
  it("按依赖顺序发布八个公开包并沿用清单 dist-tag", () => {
    const plan = createNpmPublishPlan({
      version: "0.2.0-rc.1",
      npmDistTag: "next",
      artifacts: packageNames.map((name) => ({
        kind: "npm",
        name,
        version: "0.2.0-rc.1",
        path: `npm/${name}.tgz`,
      })),
    });

    expect(plan.map((item) => item.name)).toEqual([
      "coremind-config",
      "coremind-protocol",
      "coremind-tools",
      "coremind-templates",
      "coremind-runtime",
      "coremind-ai",
      "coremind-worker",
      "coremind-cli",
    ]);
    expect(plan.every((item) => item.distTag === "next")).toBe(true);
  });

  it("中断重跑只跳过 Registry 中完整性一致的同版本包", () => {
    const integrity = npmTarballIntegrity(Buffer.from("same artifact", "utf8"));
    expect(integrity).toMatch(/^sha512-/);
    expect(decideExistingNpmArtifact(integrity, integrity)).toBe("skip-identical");
    expect(decideExistingNpmArtifact(integrity, "sha512-other")).toBe("conflict");
    expect(decideExistingNpmArtifact(integrity, "")).toBe("publish");
  });

  it("最后一个包冲突时，预检和直接发布均不会上传任何包", () => {
    withRegistry((run, calls) => {
      for (const command of ["--preflight", "--publish"]) {
        const result = run(command, "conflict");
        expect(result.status).toBe(1);
        expect(result.stderr).toContain("coremind-cli@2.2.0");
        expect(calls()).toHaveLength(8);
        expect(calls().every((call) => call.startsWith("view "))).toBe(true);
      }
    });
  });

  it("一致的已上传包可安全跳过，缺失的包可续传", () => {
    withRegistry((run, calls) => {
      expect(run("--preflight", "resume").status).toBe(0);
      expect(calls()).toHaveLength(8);
      expect(run("--publish", "resume").status).toBe(0);
      const uploads = calls().filter((call) => call.startsWith("publish "));
      expect(uploads).toHaveLength(7);
      expect(uploads.some((call) => call.includes("coremind-config.tgz"))).toBe(false);
    });
  });

  it("缺包、重复包或版本漂移都会阻止发布", () => {
    expect(() =>
      createNpmPublishPlan({ version: "0.2.0", npmDistTag: "latest", artifacts: [] }),
    ).toThrow("缺少 npm 发布物");
    expect(() =>
      createNpmPublishPlan({
        version: "0.2.0",
        npmDistTag: "latest",
        artifacts: [
          { kind: "npm", name: "coremind-config", version: "0.1.0", path: "a.tgz" },
          { kind: "npm", name: "coremind-config", version: "0.2.0", path: "b.tgz" },
        ],
      }),
    ).toThrow();
  });
});

function withRegistry(
  check: (
    run: (command: string, scenario: string) => SpawnSyncReturns<string>,
    calls: () => string[],
  ) => void,
): void {
  const bundle = mkdtempSync(path.join(tmpdir(), "coremind-npm-preflight-"));
  const log = path.join(bundle, "calls");
  const fake = path.join(bundle, "registry.mjs");
  // Windows 子进程环境不区分变量名大小写，先移除 npm 父进程注入的同名入口。
  const childEnv = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name.toLowerCase() !== "npm_execpath"),
  );
  try {
    writeFileSync(
      path.join(bundle, "release-manifest.json"),
      JSON.stringify({
        version: "2.2.0",
        npmDistTag: "latest",
        artifacts: packageNames.map((name) => ({
          kind: "npm",
          name,
          version: "2.2.0",
          path: `${name}.tgz`,
        })),
      }),
      "utf8",
    );
    for (const name of packageNames) writeFileSync(path.join(bundle, `${name}.tgz`), name, "utf8");
    writeFileSync(
      fake,
      `
import { appendFileSync } from "node:fs";
const [operation, subject] = process.argv.slice(2);
appendFileSync(process.env.COREMIND_TEST_REGISTRY_LOG, operation + " " + subject + "\\n", "utf8");
if (operation === "publish") process.exit(0);
if (operation !== "view") process.exit(2);
if (process.env.COREMIND_TEST_REGISTRY_SCENARIO === "conflict" && subject.startsWith("coremind-cli@")) {
  console.log(JSON.stringify("sha512-different"));
} else if (process.env.COREMIND_TEST_REGISTRY_SCENARIO === "resume" && subject.startsWith("coremind-config@")) {
  console.log(JSON.stringify(${JSON.stringify(npmTarballIntegrity(Buffer.from("coremind-config", "utf8")))}));
} else {
  console.error("E404");
  process.exit(1);
}
`,
      "utf8",
    );
    check(
      (command, scenario) => {
        writeFileSync(log, "", "utf8");
        return spawnSync(
          process.execPath,
          [fileURLToPath(new URL("./publish-npm-artifacts.mjs", import.meta.url)), command, bundle],
          {
            encoding: "utf8",
            env: {
              ...childEnv,
              npm_execpath: fake,
              COREMIND_TEST_REGISTRY_LOG: log,
              COREMIND_TEST_REGISTRY_SCENARIO: scenario,
            },
          },
        );
      },
      () => readFileSync(log, "utf8").trim().split("\n").filter(Boolean),
    );
  } finally {
    rmSync(bundle, { recursive: true, force: true });
  }
}
