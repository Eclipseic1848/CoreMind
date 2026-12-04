import "../../../test/setup-env.js";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CoreMindConfig } from "coremind-config";
import { CoreMindRuntime } from "coremind-runtime";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const cliPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist", "cli.js");
const mockServerPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "test",
  "mock-openai-server.mjs",
);
const mockConfigFixturePath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "test",
  "mock-config.yaml",
);
const loopMockServerPath = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../python/tests/mock_loop_server.mjs",
);
const delegationMockServerPath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "test",
  "mock-delegation-server.mjs",
);
const delegationConfigFixturePath = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "test",
  "mock-delegation-config.json",
);
const mockProjectDirectory = mkdtempSync(path.join(tmpdir(), "coremind-cli-fixture-"));
const mockConfigPath = path.join(mockProjectDirectory, "coremind.yaml");
writeFileSync(mockConfigPath, readFileSync(mockConfigFixturePath, "utf8"), "utf8");
const MOCK_PORT = 8799;
const LOOP_MOCK_PORT = 8800;
const DELEGATION_MOCK_PORT = 8801;

function runCli(
  args: string[],
  options: { cwd?: string; env?: Record<string, string>; input?: string } = {},
): {
  stdout: string;
  stderr: string;
  code: number;
} {
  const result = spawnSync("node", [cliPath, ...args], {
    encoding: "utf8",
    cwd: options.cwd,
    env: { ...process.env, ...options.env },
    input: options.input,
    timeout: 60_000,
  });
  return { stdout: result.stdout ?? "", stderr: result.stderr ?? "", code: result.status ?? -1 };
}

function runCliAsync(
  args: string[],
  options: { cwd?: string; env?: Record<string, string> } = {},
): Promise<{ stdout: string; stderr: string; code: number }> {
  return new Promise((resolve, reject) => {
    const child = spawn("node", [cliPath, ...args], {
      cwd: options.cwd,
      env: { ...minimalSubprocessEnv(), ...options.env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("CLI 子进程在 60 秒内未结束"));
    }, 60_000);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code: code ?? -1 });
    });
  });
}

function minimalSubprocessEnv(): NodeJS.ProcessEnv {
  const names = [
    "PATH",
    "Path",
    "PATHEXT",
    "SystemRoot",
    "COMSPEC",
    "HOME",
    "USERPROFILE",
    "TMP",
    "TEMP",
    "TMPDIR",
  ];
  return Object.fromEntries(
    names.flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]])),
  );
}

let mockServer: ReturnType<typeof spawn> | undefined;
let loopMockServer: ReturnType<typeof spawn> | undefined;
let delegationMockServer: ReturnType<typeof spawn> | undefined;

beforeAll(async () => {
  mockServer = spawn("node", [mockServerPath, String(MOCK_PORT)], { stdio: "ignore" });
  loopMockServer = spawn("node", [loopMockServerPath, String(LOOP_MOCK_PORT)], {
    stdio: "ignore",
  });
  delegationMockServer = spawn("node", [delegationMockServerPath, String(DELEGATION_MOCK_PORT)], {
    stdio: "ignore",
  });
  await Promise.all(
    [MOCK_PORT, LOOP_MOCK_PORT, DELEGATION_MOCK_PORT].map((port) => waitForServer(port)),
  );
}, 30_000);

afterAll(() => {
  mockServer?.kill();
  loopMockServer?.kill();
  delegationMockServer?.kill();
});

describe("coremind CLI 端到端", () => {
  it.each([
    { keys: [undefined], final: "DRAFT" },
    { keys: ["a", undefined], final: "REVIEWED" },
    { keys: ["a", "b", "a"], final: "FINAL" },
  ])(
    "工作流的最终步骤事件、SDK 正文和 --print 一致：$final",
    async ({ keys, final }) => {
      const cwd = mkdtempSync(path.join(tmpdir(), "coremind-cli-workflow-"));
      const env = { COREMIND_TEST_API_KEY: "test-only" };
      try {
        const config: CoreMindConfig = {
          schemaVersion: 2,
          name: "workflow",
          agents: { main: {} },
          provider: {
            id: "mock",
            model: "mock-model",
            apiKeyEnv: "COREMIND_TEST_API_KEY",
            baseUrl: `http://127.0.0.1:${MOCK_PORT}/v1`,
          },
          workflow: keys.map((saveAs, index) => ({
            id: `s${index}`,
            type: "prompt",
            agent: "main",
            input: ["DRAFT", "REVIEWED", "FINAL"][index]!,
            ...(saveAs ? { saveAs } : {}),
          })),
        };
        const file = path.join(cwd, "coremind.json");
        writeFileSync(file, JSON.stringify(config), "utf8");
        const result = await (
          await CoreMindRuntime.create({ config, configDir: cwd, cwd, env, initialPrompt: "运行" })
        ).run();
        expect(result.outcome.status).toBe("succeeded");
        const lastOutput = result.trace
          .map((entry) => entry.event)
          .filter((event) => event.type === "step_output")
          .at(-1);
        expect(lastOutput?.text).toBe(`mock回复：${final}`);
        expect(result.transcript).toBe(lastOutput?.text);
        expect([...result.outputs.keys()]).toEqual([
          ...new Set(keys.filter((key) => key !== undefined)),
        ]);
        const cli = await runCliAsync(["run", file, "--prompt", "运行", "--print"], { cwd, env });
        expect(cli.code, cli.stderr).toBe(0);
        expect(cli.stdout).toBe(`${result.transcript}\n`);
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    },
    65_000,
  );

  it("run --print 对截断返回 1，stdout 保留部分正文且 stderr 给出诊断", async () => {
    const result = await runCliAsync(
      ["run", mockConfigPath, "--prompt", "__COREMIND_OUTPUT_LIMIT__", "--print"],
      { env: { COREMIND_TEST_API_KEY: "test-only" } },
    );
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("保留的部分正文\n");
    expect(result.stderr).toContain("模型输出达到单次输出上限");
  }, 65_000);

  it("run --json-events 对截断输出类型化失败且无正常完成回执", async () => {
    const result = await runCliAsync(
      ["run", mockConfigPath, "--prompt", "__COREMIND_OUTPUT_LIMIT__", "--json-events"],
      { env: { COREMIND_TEST_API_KEY: "test-only" } },
    );
    const events = result.stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(result.code).toBe(1);
    expect(events.at(-1)).toMatchObject({
      type: "run_result",
      snapshot: {
        outcome: {
          status: "failed",
          finishReason: "model_output_limit",
          error: { code: "model_output_limit" },
        },
      },
    });
    expect(
      events
        .filter((event) => event.type === "text_delta")
        .map((event) => event.delta)
        .join(""),
    ).toBe("保留的部分正文");
    expect(events.some((event) => event.type === "input_completed")).toBe(false);
    expect(result.stderr).toContain("模型输出达到单次输出上限");
  }, 65_000);
  it("run 人类输出展示 Child Run 目标、状态和成功结果摘要", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "coremind-cli-child-run-"));
    const yaml = path.join(dir, "coremind.yaml");
    writeFileSync(yaml, delegationConfig(DELEGATION_MOCK_PORT), "utf8");

    const { stdout, stderr, code } = await runCliAsync(["run", yaml, "--prompt", "完成父任务"], {
      cwd: dir,
      env: { COREMIND_TEST_API_KEY: "test-only" },
    });

    expect(stderr).toBe("");
    expect(code).toBe(0);
    expect(stdout).toContain("Child Run");
    expect(stdout).toContain("目标 researcher");
    expect(stdout).toContain("状态 joined");
    expect(stdout).toContain("结果 succeeded (completed)");
    expect(stdout).toContain("未决风险 0");
  }, 65_000);

  it("run --json-events 输出稳定的 Child Run 身份、结果与恢复决策", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "coremind-cli-child-json-"));
    const yaml = path.join(dir, "coremind.yaml");
    writeFileSync(yaml, delegationConfig(DELEGATION_MOCK_PORT), "utf8");

    const { stdout, stderr, code } = await runCliAsync(
      ["run", yaml, "--prompt", "完成父任务", "--json-events"],
      { cwd: dir, env: { COREMIND_TEST_API_KEY: "test-only" } },
    );
    const events = stdout
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    const child = events.find((event) => event.type === "child_run");

    expect(stderr).toBe("");
    expect(code).toBe(0);
    expect(child).toMatchObject({
      version: 1,
      target: "researcher",
      status: "joined",
      outcome: { status: "succeeded", finishReason: "completed" },
      recovery: { resumable: false, requiresHuman: false },
    });
    expect(child?.parentRunId).toEqual(expect.any(String));
    expect(child?.childRunId).toEqual(expect.any(String));
    expect(child?.delegationId).toEqual(expect.any(String));
    expect(events.at(-1)?.type).toBe("run_result");
  }, 65_000);

  it("--version 输出版本号（验证安装）", () => {
    const { stdout, code } = runCli(["--version"]);
    expect(code).toBe(0);
    expect(stdout).toMatch(/coremind v\d+\.\d+\.\d+/);
  });

  it("list-templates 列出资料整理助手及已有模板", () => {
    const { stdout, code } = runCli(["list-templates"]);
    expect(code).toBe(0);
    for (const id of [
      "translator",
      "blog-writer",
      "document-assistant",
      "code-reviewer",
      "bug-squasher",
      "hr-interviewer",
      "contract-reviewer",
      "weekly-report",
      "customer-triage",
    ]) {
      expect(stdout).toContain(id);
    }
  });

  it("templates 是 list-templates 的易发现别名", () => {
    const { stdout, code } = runCli(["templates"]);
    expect(code).toBe(0);
    expect(stdout).toContain("translator");
  });

  it("providers 列出可配置入口并链接版本认证，不沿用历史标签", () => {
    const { stdout, code } = runCli(["providers"]);
    expect(code).toBe(0);
    expect(stdout).toContain("alibaba-model-studio");
    expect(stdout).toContain("deepseek");
    expect(stdout).toContain(
      "https://eclipseic1848.github.io/CoreMind/providers/README.zh-CN.html",
    );
    expect(stdout).not.toMatch(/CoreMind 已认证|尚未认证/);
  });

  it("runtime-only 在新目录和已有业务目录只创建最小配置", () => {
    const cwd = mkdtempSync(path.join(tmpdir(), "coremind-runtime-only-"));
    const args = ["--runtime-only", "--provider", "deepseek", "--model", "deepseek-flash"];
    expect(runCli(["create", "first-agent", ...args], { cwd }).code).toBe(0);
    expect(readdirSync(path.join(cwd, "first-agent"))).toEqual(["coremind.yaml"]);
    const document = path.join(cwd, "business.txt");
    writeFileSync(document, "原有资料", "utf8");
    expect(runCli(["create", ".", ...args], { cwd }).code).toBe(0);
    const configPath = path.join(cwd, "coremind.yaml");
    const config = readFileSync(configPath, "utf8");
    expect(config).toContain("deepseek-flash");
    expect(config).not.toMatch(/(?:tools|skills|mcp):/);
    expect(runCli(["create", ".", "--runtime-only"], { cwd }).code).toBe(0);
    expect(readFileSync(configPath, "utf8")).toBe(config);
    expect(readFileSync(document, "utf8")).toBe("原有资料");
    expect(runCli(["create", "conflict", ...args, "--template", "translator"], { cwd }).code).toBe(
      1,
    );
    expect(readdirSync(cwd).sort()).toEqual(["business.txt", "coremind.yaml", "first-agent"]);
  });

  it("非交互 create 未选择 Provider 时失败并给出命令", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "coremind-provider-required-"));
    const { code, stderr } = runCli(
      ["create", "missing-provider", "--template", "translator", "--language", "typescript"],
      { cwd: dir },
    );
    expect(code).toBe(1);
    expect(stderr).toContain("--provider");
  });

  it.each(["my-agent", "2026"])("create 将项目名 %s 保留为字符串", (name) => {
    const dir = mkdtempSync(path.join(tmpdir(), "coremind-e2e-"));
    const { code } = runCli(
      [
        "create",
        name,
        "--template",
        "translator",
        "--language",
        "typescript",
        "--provider",
        "alibaba-model-studio",
      ],
      { cwd: dir },
    );
    expect(code).toBe(0);
    const yaml = readFileSync(path.join(dir, name, "coremind.yaml"), "utf8");
    expect(yaml).toContain(`name: "${name}"`);
    expect(yaml).toContain(`description: "${name}`);
    expect(yaml).toContain("id: alibaba-model-studio");
    expect(yaml).toContain("apiKeyEnv: DASHSCOPE_API_KEY");
    const checked = runCli(["check", "coremind.yaml"], {
      cwd: path.join(dir, name),
      env: { DASHSCOPE_API_KEY: "test-only" },
    });
    expect(checked.code, checked.stdout + checked.stderr).toBe(0);
    expect(readFileSync(path.join(dir, name, ".env.example"), "utf8")).toBe("DASHSCOPE_API_KEY=\n");
    expect(existsSync(path.join(dir, name, ".env.example"))).toBe(true);
    expect(existsSync(path.join(dir, name, "skills", "project-agent", "SKILL.md"))).toBe(true);
    expect(existsSync(path.join(dir, name, "docs", "development-sop.en.md"))).toBe(true);
  });

  it.each([false, true])(
    "资料模板保留所选 Provider、服务凭据和已有变量（已有环境=%s）",
    (hasEnv) => {
      const dir = mkdtempSync(path.join(tmpdir(), "coremind-document-"));
      const envFile = path.join(dir, ".env.example");
      if (hasEnv)
        writeFileSync(envFile, "EXISTING=value\nCOREMIND_MEMORY_AUTHORIZATION=existing", "utf8");
      const { code } = runCli(
        [
          "create",
          ".",
          "--template",
          "document-assistant",
          "--language",
          "typescript",
          "--provider",
          "deepseek",
        ],
        { cwd: dir },
      );
      expect(code).toBe(0);
      expect(readFileSync(path.join(dir, "coremind.yaml"), "utf8")).toContain(
        "apiKeyEnv: DEEPSEEK_API_KEY",
      );
      const vars = readFileSync(envFile, "utf8");
      expect(vars).toContain("DEEPSEEK_API_KEY=\n");
      expect(vars).not.toContain("DASHSCOPE_API_KEY=");
      expect(vars).toContain("COREMIND_KNOWLEDGE_AUTHORIZATION=\n");
      expect(vars.match(/^COREMIND_MEMORY_AUTHORIZATION=/gm)).toHaveLength(1);
      if (hasEnv)
        expect(vars).toContain("EXISTING=value\nCOREMIND_MEMORY_AUTHORIZATION=existing\n");
      for (const asset of [
        "run.mts",
        "run.py",
        "enable-ontology.mjs",
        "skills/document-comparison/SKILL.md",
      ]) {
        expect(existsSync(path.join(dir, asset)), asset).toBe(true);
      }
    },
  );

  it("create 非法名称退出码 1", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "coremind-e2e-"));
    const { code, stderr } = runCli(
      [
        "create",
        "Bad Name",
        "--template",
        "translator",
        "--language",
        "typescript",
        "--provider",
        "alibaba-model-studio",
      ],
      { cwd: dir },
    );
    expect(code).toBe(1);
    expect(stderr).toContain("小写字母");
  });

  it("create 未知模板退出码 1", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "coremind-e2e-"));
    const { code } = runCli(
      [
        "create",
        "x",
        "--template",
        "not-exist",
        "--language",
        "typescript",
        "--provider",
        "alibaba-model-studio",
      ],
      { cwd: dir },
    );
    expect(code).toBe(1);
  });

  it("create 接入已有 JavaScript 工程时自动检测语言且不覆盖 README", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "coremind-existing-"));
    writeFileSync(path.join(dir, "package.json"), '{"name":"existing"}', "utf8");
    writeFileSync(path.join(dir, "README.md"), "用户原有说明", "utf8");

    const { code, stdout } = runCli(
      ["create", ".", "--template", "translator", "--provider", "alibaba-model-studio"],
      { cwd: dir },
    );

    expect(code).toBe(0);
    expect(stdout).toContain("javascript");
    expect(readFileSync(path.join(dir, "README.md"), "utf8")).toBe("用户原有说明");
    expect(existsSync(path.join(dir, "src", "tools", "example.js"))).toBe(true);
  });

  it.each([
    ["python", "py"],
    ["typescript", "ts"],
  ])(
    "create 要求为混合工程显式选择 %s",
    (language, extension) => {
      const cwd = mkdtempSync(path.join(tmpdir(), "coremind-mixed-"));
      try {
        writeFileSync(path.join(cwd, "pyproject.toml"), "[project]\nname = 'mixed'\n", "utf8");
        writeFileSync(path.join(cwd, "tsconfig.json"), "{}", "utf8");
        const args = ["create", ".", "--template", "translator", "--provider", "deepseek"];
        const unspecified = runCli(args, { cwd });
        expect(unspecified.code).toBe(1);
        expect(unspecified.stderr).toContain("--language");
        expect(readdirSync(cwd).sort()).toEqual(["pyproject.toml", "tsconfig.json"]);

        expect(runCli([...args, "--language", language], { cwd }).code).toBe(0);
        expect(existsSync(path.join(cwd, "src", "tools", `example.${extension}`))).toBe(true);
      } finally {
        rmSync(cwd, { recursive: true, force: true });
      }
    },
    15_000,
  );

  it("check 对脚手架完整的 standard 项目返回通过", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "coremind-check-e2e-"));
    const created = runCli(
      [
        "create",
        "checked-agent",
        "--template",
        "translator",
        "--language",
        "typescript",
        "--provider",
        "alibaba-model-studio",
      ],
      { cwd: dir },
    );
    expect(created.code).toBe(0);

    const projectDir = path.join(dir, "checked-agent");
    const checked = runCli(["check", "coremind.yaml"], {
      cwd: projectDir,
      env: { DASHSCOPE_API_KEY: "test-key" },
    });
    expect(checked.code).toBe(0);
    expect(checked.stdout).toContain("质量门禁通过");
  }, 15_000);

  it("check 在文件名前后使用 --json 都检查指定文件，并读取 --profile 的值", () => {
    const cwd = mkdtempSync(path.join(tmpdir(), "coremind-check-args-"));
    try {
      const valid = "schemaVersion: 2\nname: selected\nagents:\n  main: {}\n";
      writeFileSync(path.join(cwd, "coremind.yaml"), valid, "utf8");
      writeFileSync(path.join(cwd, "valid.yaml"), valid, "utf8");
      writeFileSync(path.join(cwd, "invalid.yaml"), "schemaVersion: 0\n", "utf8");
      for (const file of ["valid.yaml", "invalid.yaml"]) {
        for (const flags of [
          ["--json", file],
          [file, "--json"],
        ]) {
          const checked = runCli(["check", ...flags, "--profile", "development"], {
            cwd,
            env: { DEEPSEEK_API_KEY: "test-key" },
          });
          expect(checked.code).toBe(file === "valid.yaml" ? 0 : 1);
          if (checked.code === 0) {
            expect(JSON.parse(checked.stdout)).toMatchObject({
              passed: true,
              profile: "development",
            });
          }
        }
      }
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }, 30_000);

  it("check 不允许用覆盖原因绕过明文密钥", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "coremind-check-secret-e2e-"));
    const configPath = path.join(dir, "coremind.yaml");
    writeFileSync(
      configPath,
      [
        "schemaVersion: 2",
        "name: unsafe",
        "provider:",
        "  id: unsafe",
        "  baseUrl: http://127.0.0.1:8799/v1",
        "  model: mock-model",
        "  apiKey: plaintext",
        "agents:",
        "  main:",
        "    systemPrompt: 测试",
        "runtime: {}",
        "permissions:",
        "  mode: ask",
        "  workspaceOnly: true",
        "  network: ask",
        "quality:",
        "  profile: development",
      ].join("\n"),
      "utf8",
    );

    const checked = runCli(["check", configPath, "--override-reason", "临时接受风险"], {
      cwd: dir,
    });
    expect(checked.code).toBe(1);
    expect(checked.stdout + checked.stderr).toContain("execution_security_violation");
  });

  it.each(["run", "chat", "eval"])("%s 对明文凭据通过同一安全门失败", (command) => {
    const dir = mkdtempSync(path.join(tmpdir(), `coremind-${command}-security-e2e-`));
    const configPath = path.join(dir, "coremind.yaml");
    const suitePath = path.join(dir, "scenarios.yaml");
    writeFileSync(
      configPath,
      [
        "schemaVersion: 2",
        "name: unsafe-entry",
        "provider:",
        "  id: unsafe",
        "  baseUrl: http://127.0.0.1:9/v1",
        "  model: probe",
        "  apiKey: plaintext",
        "agents:",
        "  main: {}",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      suitePath,
      [
        "schemaVersion: 1",
        "scenarios:",
        "  - id: unsafe",
        "    input: probe",
        "    expected:",
        "      contains:",
        "        - never",
      ].join("\n"),
      "utf8",
    );
    const args =
      command === "run"
        ? ["run", configPath, "--prompt", "probe"]
        : command === "eval"
          ? ["eval", configPath, "--suite", suitePath, "--json"]
          : ["chat", configPath];
    const result = runCli(args, { cwd: dir, input: "" });

    expect(result.code).not.toBe(0);
    expect(result.stdout + result.stderr).toContain(
      command === "eval" ? "execution_security_violation" : "配置中存在明文 apiKey",
    );
  });

  it("CLI 对无 resolver 的 SecretRef 使用稳定错误且不泄漏引用", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "coremind-cli-secret-ref-e2e-"));
    const configPath = path.join(dir, "coremind.yaml");
    const suitePath = path.join(dir, "scenarios.yaml");
    const opaqueRef = "opaque/cli/key/never-log";
    writeFileSync(
      configPath,
      [
        "schemaVersion: 2",
        "name: cli-secret-ref",
        "provider:",
        "  id: unsafe",
        "  baseUrl: http://127.0.0.1:9/v1",
        "  model: probe",
        `  apiKeySecretRef: { secretRef: ${opaqueRef} }`,
        "agents:",
        "  main: {}",
      ].join("\n"),
      "utf8",
    );
    writeFileSync(
      suitePath,
      [
        "schemaVersion: 1",
        "scenarios:",
        "  - id: unsafe",
        "    input: probe",
        "    expected:",
        "      contains:",
        "        - never",
      ].join("\n"),
      "utf8",
    );
    const result = runCli(["eval", configPath, "--suite", suitePath, "--json"], { cwd: dir });
    const output = result.stdout + result.stderr;

    expect(result.code).not.toBe(0);
    expect(output).toContain("secret_reference_unresolved");
    expect(output).not.toContain(opaqueRef);
  });

  it("eval 使用真实 Runtime 运行场景并输出发布判断", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "coremind-eval-e2e-"));
    const suitePath = path.join(dir, "scenarios.yaml");
    writeFileSync(
      suitePath,
      [
        "schemaVersion: 1",
        "scenarios:",
        "  - id: greeting",
        "    input: 评测输入",
        "    expected:",
        "      contains:",
        "        - mock回复：评测输入",
      ].join("\n"),
      "utf8",
    );

    const evaluated = runCli(["eval", mockConfigPath, "--suite", suitePath], {
      cwd: dir,
      env: { MOCK_PORT: String(MOCK_PORT) },
    });
    expect(evaluated.code).toBe(0);
    expect(evaluated.stdout).toContain("1/1");
    expect(evaluated.stdout).toContain("达到评测门槛");
  });

  it("doctor 全绿时退出码 0", () => {
    const { code, stdout } = runCli(["doctor"], { env: { DEEPSEEK_API_KEY: "test-key" } });
    expect(code).toBe(0);
    expect(stdout).toContain("全部正常");
  });

  it("从 cwd 加载 .env、保留已有变量并保持管道输出干净", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "coremind-e2e-"));
    const file = path.join(dir, ".env");
    writeFileSync(file, "DEEPSEEK_API_KEY=from-dotenv\n", "utf8");
    const loaded = await runCliAsync(["doctor"], { cwd: dir });
    expect(loaded.code).toBe(0);
    expect(loaded.stdout).not.toContain("未配置：DEEPSEEK_API_KEY");
    expect(loaded.stderr).toBe("");

    const version = await runCliAsync(["--version"], { cwd: dir });
    expect(version).toMatchObject({ code: 0, stderr: "" });
    const cliManifest = JSON.parse(
      readFileSync(path.join(path.dirname(cliPath), "..", "package.json"), "utf8"),
    );
    expect(version.stdout.trim()).toBe(`coremind v${cliManifest.version}`);

    writeFileSync(file, "DEEPSEEK_API_KEY=\n", "utf8");
    const existing = await runCliAsync(["doctor"], {
      cwd: dir,
      env: { DEEPSEEK_API_KEY: "from-host" },
    });
    expect(existing).toMatchObject({ code: 0, stderr: "" });
  });

  it("doctor 使用配置声明的 apiKeyEnv，而不是无关的固定清单", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "coremind-doctor-provider-"));
    const configPath = path.join(dir, "coremind.yaml");
    writeFileSync(
      configPath,
      [
        "schemaVersion: 2",
        "name: provider-doctor",
        "provider:",
        "  id: alibaba-model-studio",
        "  model: qwen-plus",
        "  apiKeyEnv: DASHSCOPE_API_KEY",
        "agents:",
        "  main:",
        "    systemPrompt: 测试助手",
      ].join("\n"),
      "utf8",
    );

    const configured = runCli(["doctor", configPath], {
      cwd: dir,
      env: {
        DASHSCOPE_API_KEY: "test-key",
        DEEPSEEK_API_KEY: "",
        OPENAI_API_KEY: "",
        MOONSHOT_API_KEY: "",
        ZAI_API_KEY: "",
      },
    });
    expect(configured.code).toBe(0);
    expect(configured.stdout).toContain("DASHSCOPE_API_KEY 已配置");
    expect(configured.stdout).not.toContain("未配置：DEEPSEEK_API_KEY");

    const missing = runCli(["doctor", configPath], {
      cwd: dir,
      env: {
        DASHSCOPE_API_KEY: "",
        DEEPSEEK_API_KEY: "",
        OPENAI_API_KEY: "",
        MOONSHOT_API_KEY: "",
        ZAI_API_KEY: "",
      },
    });
    expect(missing.code).toBe(1);
    expect(missing.stdout).toContain("未配置：DASHSCOPE_API_KEY");
    expect(missing.stdout).not.toContain("未配置：DEEPSEEK_API_KEY");
  });

  it("run 连接 mock server 输出最终文本（--print）", () => {
    const { stdout, code } = runCli(
      ["run", mockConfigPath, "--prompt", "你好世界测试", "--print"],
      {
        env: { MOCK_PORT: String(MOCK_PORT) },
      },
    );
    expect(code).toBe(0);
    expect(stdout).toContain("mock回复：你好世界测试");
  });

  it("run 默认模式输出质量摘要", () => {
    const { stdout, code } = runCli(["run", mockConfigPath, "--prompt", "质量测试"], {
      env: { MOCK_PORT: String(MOCK_PORT) },
    });
    expect(code).toBe(0);
    expect(stdout).toContain("运行完成");
    expect(stdout).toContain("耗时");
  });

  it("run --json-events 最后一行输出稳定的 run_result 终态", () => {
    const { stdout, code, stderr } = runCli(
      ["run", mockConfigPath, "--prompt", "JSON 终态测试", "--json-events"],
      { env: { MOCK_PORT: String(MOCK_PORT) } },
    );
    const lines = stdout
      .trim()
      .split("\n")
      .map(
        (line) =>
          JSON.parse(line) as {
            type?: string;
            runId?: string;
            outcome?: { status?: string };
            snapshot?: { schemaVersion?: number; runId?: string; outcome?: { status?: string } };
          },
      );

    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(lines.at(-1)).toMatchObject({
      type: "run_result",
      outcome: { status: "succeeded" },
      snapshot: { schemaVersion: 1, outcome: { status: "succeeded" } },
    });
    expect(lines.at(-1)?.snapshot?.runId).toBe(lines.at(-1)?.runId);
  });

  it("run --json-events 输出 Loop 状态序列并以复验成功结束", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "coremind-cli-loop-"));
    const configPath = path.join(dir, "coremind.yaml");
    writeFileSync(
      configPath,
      [
        "schemaVersion: 2",
        "name: CLI Loop 验收",
        "provider:",
        "  id: probe",
        `  baseUrl: http://127.0.0.1:${LOOP_MOCK_PORT}/v1`,
        "  model: probe-model",
        "  apiKeyEnv: COREMIND_TEST_API_KEY",
        "agents:",
        "  coder:",
        "    systemPrompt: 编码",
        "  reviewer:",
        "    systemPrompt: 验证",
        "loop:",
        "  execute:",
        "    agent: coder",
        "    input: 执行 {{prompt}}",
        "  verify:",
        "    agent: reviewer",
        "    input: 验证 {{candidate.text}}",
        "    passIf: '{{text}} == PASS'",
        "  repair:",
        "    agent: coder",
        "    input: 根据 {{verification.text}} 修复",
        "  maxRepeatedAction: 3",
      ].join("\n"),
      "utf8",
    );

    const { stdout, stderr, code } = runCli(
      ["run", configPath, "--prompt", "修复缺陷", "--json-events"],
      { cwd: dir },
    );
    const lines = stdout
      .trim()
      .split("\n")
      .map(
        (line) =>
          JSON.parse(line) as {
            type?: string;
            to?: string;
            outcome?: { status?: string };
          },
      );
    const states = lines
      .filter((line) => line.type === "loop_state")
      .map((line) => line.to as string);

    expect(code).toBe(0);
    expect(stderr).toBe("");
    expect(states).toEqual(["executing", "verifying", "repairing", "verifying", "succeeded"]);
    expect(lines.at(-1)).toMatchObject({
      type: "run_result",
      outcome: { status: "succeeded" },
    });
  });

  it("run 拒绝同时使用 --print 与 --json-events，避免污染机器输出", () => {
    const { code, stderr } = runCli([
      "run",
      mockConfigPath,
      "--prompt",
      "冲突参数",
      "--print",
      "--json-events",
    ]);

    expect(code).toBe(1);
    expect(stderr).toContain("不能同时使用");
  });

  it("run 非法 --session id（路径穿越防护）退出码 1", () => {
    const { code, stderr } = runCli(["run", mockConfigPath, "--session", "../../evil"], {
      env: { MOCK_PORT: String(MOCK_PORT) },
    });
    expect(code).toBe(1);
    expect(stderr).toContain("会话 id");
  });

  it("run 指定 --session 但配置未启用会话时明确失败", () => {
    const { code, stderr } = runCli(
      ["run", mockConfigPath, "--prompt", "测试", "--session", "silent-session"],
      { env: { MOCK_PORT: String(MOCK_PORT) } },
    );

    expect(code).toBe(1);
    expect(stderr).toContain("session.enabled");
  });

  it("run 不存在的配置文件退出码 1", () => {
    const { code } = runCli(["run", "no-such-file.yaml"]);
    expect(code).toBe(1);
  });

  it("run --resume 对未知 RunState 明确失败", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "coremind-resume-e2e-"));
    const configPath = path.join(dir, "coremind.yaml");
    writeFileSync(
      configPath,
      [
        "schemaVersion: 2",
        "name: resume-test",
        "agents:",
        "  main:",
        "    systemPrompt: 测试",
      ].join("\n"),
      "utf8",
    );

    const { code, stderr } = runCli(
      ["run", configPath, "--resume", "missing-run", "--prompt", "原始输入"],
      { cwd: dir },
    );

    expect(code).toBe(1);
    expect(stderr).toContain("没有可恢复的 RunState");
  });

  it("run 非法配置退出码 1", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "coremind-e2e-"));
    const bad = path.join(dir, "bad.yaml");
    require("node:fs").writeFileSync(bad, "schemaVersion: 2\nagents: not-an-object\n", "utf8");
    const { code, stderr } = runCli(["run", bad]);
    expect(code).toBe(1);
    expect(stderr.length).toBeGreaterThan(0);
  });

  it("未知命令退出码 1 且打印帮助", () => {
    const { code, stdout } = runCli(["frobnicate"]);
    expect(code).toBe(1);
    expect(stdout).toContain("用法");
  });

  it("run --session 保存并在二次运行恢复（断点续聊）", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "coremind-e2e-"));
    const yaml = path.join(dir, "session.yaml");
    writeFileSync(
      yaml,
      [
        "schemaVersion: 2",
        "name: session-test",
        "provider:",
        "  id: mock",
        "  baseUrl: http://127.0.0.1:8799/v1",
        "  model: mock-model",
        "  apiKeyEnv: COREMIND_TEST_API_KEY",
        "agents:",
        "  main:",
        "    systemPrompt: 测试助手",
        "session:",
        "  enabled: true",
        "  dir: ./sessions",
      ].join("\n"),
      "utf8",
    );
    const env = { MOCK_PORT: String(MOCK_PORT) };
    const first = runCli(["run", yaml, "--prompt", "第一轮", "--session", "s1", "--print"], {
      cwd: dir,
      env,
    });
    expect(first.code).toBe(0);
    expect(first.stdout).not.toContain("会话已保存");
    expect(first.stdout.trim()).not.toBe("");
    expect(existsSync(path.join(dir, "sessions", "s1.jsonl"))).toBe(true);

    const second = runCli(["run", yaml, "--prompt", "第二轮", "--session", "s1", "--print"], {
      cwd: dir,
      env,
    });
    expect(second.code).toBe(0);
    expect(second.stdout).not.toContain("已恢复会话 s1");
    expect(second.stdout.trim()).not.toBe("");
    const session = readFileSync(path.join(dir, "sessions", "s1.jsonl"), "utf8");
    expect(session).toContain("第一轮");
    expect(session).toContain("第二轮");
  });

  it("chat 管道 EOF 等待当前对话自然完成", () => {
    const { stdout, code } = runCli(["chat", mockConfigPath, "--quiet"], {
      env: { MOCK_PORT: String(MOCK_PORT) },
      input: "第一轮\n",
    });
    expect(code).toBe(0);
    expect(stdout).toContain("mock回复：第一轮");
  });

  it("chat 交互：/help 显示命令", () => {
    const { stdout, code } = runCli(["chat", mockConfigPath, "--quiet"], {
      env: { MOCK_PORT: String(MOCK_PORT) },
      input: "/help\n/exit\n",
    });
    expect(code).toBe(0);
    expect(stdout).toContain("/exit");
  });

  it("chat 指定 --session 但配置未启用会话时明确失败", () => {
    const { code, stderr } = runCli(
      ["chat", mockConfigPath, "--session", "silent-session", "--quiet"],
      {
        env: { MOCK_PORT: String(MOCK_PORT) },
        input: "/exit\n",
      },
    );

    expect(code).toBe(1);
    expect(stderr).toContain("session.enabled");
  });

  it("run --max-steps 超出上限返回预算退出码 3", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "coremind-e2e-"));
    const yaml = path.join(dir, "maxsteps.yaml");
    writeFileSync(
      yaml,
      [
        "schemaVersion: 2",
        "name: max-steps",
        "provider:",
        "  id: mock",
        "  baseUrl: http://127.0.0.1:8799/v1",
        "  model: mock-model",
        "  apiKeyEnv: COREMIND_TEST_API_KEY",
        "agents:",
        "  a:",
        "    systemPrompt: 助手A",
        "  b:",
        "    systemPrompt: 助手B",
        "workflow:",
        "  - id: s1",
        "    type: call",
        "    agent: a",
        "    input: 第一步",
        "  - id: s2",
        "    type: call",
        "    agent: b",
        "    input: 第二步",
      ].join("\n"),
      "utf8",
    );
    const { code, stderr } = runCli(["run", yaml, "--max-steps", "1"], {
      env: { MOCK_PORT: String(MOCK_PORT) },
    });
    expect(code).toBe(3);
    expect(stderr).toContain("步骤数超过上限");
  });
});

function delegationConfig(port: number): string {
  const config = JSON.parse(readFileSync(delegationConfigFixturePath, "utf8")) as {
    provider: { baseUrl: string };
    runtime: { runTimeoutMs: number };
  };
  config.provider.baseUrl = `http://127.0.0.1:${port}/v1`;
  // CLI 成功输出验收为慢速 Windows 留出父级启动余量，不改变 Child 的 20 秒预算。
  config.runtime.runTimeoutMs = 50_000;
  return JSON.stringify(config);
}

async function waitForServer(port: number): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await canConnect(port)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`mock server 未在端口 ${port} 就绪`);
}

function canConnect(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}
