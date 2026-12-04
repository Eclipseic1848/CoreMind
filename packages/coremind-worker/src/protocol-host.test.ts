import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { mkdir, mkdtemp, readFile, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CoreMindError,
  type CoreMindRuntimeOptions,
  FileRunStore,
  fingerprintRunConfig,
  parseAndValidate,
  type RunControlCommand,
  RunStateJournal,
} from "coremind-ai";
import { ControlInbox, type RunId } from "coremind-ai/internal";
import { PROTOCOL_V2_VERSION } from "coremind-protocol";
import { describe, expect, it, vi } from "vitest";
import { ProtocolHost } from "./index.js";

process.env.DEEPSEEK_API_KEY = "test-only";

describe("ProtocolHost", () => {
  it("v2 已接受的项目加载拒绝在 query、events 与持久事实保留安全错误身份", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-v2-trust-error-"));
    const factory = vi.fn(async () => {
      throw new Error("不应创建 Runtime");
    });
    const host = new ProtocolHost({ send: () => {}, runtimeFactory: factory });
    const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
    const runId = "trust-error";
    const outcome = {
      status: "failed",
      finishReason: "execution_security_violation",
      error: {
        code: "execution_security_violation",
        message: "加载项目脚本需要宿主明确批准",
      },
    };
    try {
      await writeFile(path.join(dir, "untrusted.mjs"), "export default {};\n", "utf8");
      await initializeV2With(host, {
        config: {
          schemaVersion: 2,
          name: "trust-error",
          agents: { main: {} },
          tools: [{ path: "untrusted.mjs", effect: { operations: ["read"], reversible: true } }],
        },
        configDir: dir,
        cwd: dir,
      });
      expect(
        await host.handle({
          jsonrpc: "2.0",
          protocolVersion: "2.0",
          id: "run-trust-error",
          method: "run",
          params: { runId, input: "执行" },
        }),
      ).toMatchObject({ result: { runId, selectedProtocol: "2.0" } });
      expect((await waitForFinishedProjection(host, runId)).outcome).toEqual(outcome);
      const events = await host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "trust-events",
        method: "events",
        params: { runId, afterSequence: 0 },
      });
      expect(events).toMatchObject({
        result: {
          events: expect.arrayContaining([
            expect.objectContaining({ eventType: "fact.finish", payload: { outcome } }),
          ]),
        },
      });
      expect((await store.read(runId)).at(-1)).toMatchObject({
        kind: "finish",
        payload: { outcome },
      });
      expect(factory).not.toHaveBeenCalled();
    } finally {
      await host.shutdown();
      expect(path.dirname(path.resolve(dir))).toBe(path.resolve(tmpdir()));
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    {
      label: "安全拒绝",
      phase: "factory",
      error: new CoreMindError("execution_security_violation", "Bearer startup-sensitive-value"),
      code: "execution_security_violation",
      status: "failed",
    },
    {
      label: "人工暂停",
      phase: "factory",
      error: new CoreMindError("loop_paused", "Bearer startup-sensitive-value"),
      code: "loop_paused",
      status: "paused",
    },
    {
      label: "瞬态系统错误",
      phase: "factory",
      error: Object.assign(new Error("Bearer startup-sensitive-value"), { code: "ECONNRESET" }),
      code: "network_error",
      status: "failed",
    },
    {
      label: "后台超时",
      phase: "run",
      error: new CoreMindError("run_timeout", "Bearer startup-sensitive-value"),
      code: "run_timeout",
      status: "timeout",
    },
    {
      label: "未知外部错误码",
      phase: "factory",
      error: Object.assign(new Error("Bearer startup-sensitive-value"), {
        code: "vendor_error?token=startup-sensitive-value",
      }),
      code: "unclassified_error",
      status: "paused",
    },
    {
      label: "未知后台异常",
      phase: "run",
      error: new Error("Bearer startup-sensitive-value"),
      code: "unclassified_error",
      status: "paused",
    },
    {
      label: "空异常 undefined",
      phase: "factory",
      error: undefined,
      code: "unclassified_error",
      status: "paused",
    },
    {
      label: "空异常 null",
      phase: "run",
      error: null,
      code: "unclassified_error",
      status: "paused",
    },
  ])("已接受的 $label 沿用 v1/v2 共享错误合同，脱敏后可重新查询", async (failure) => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-v2-startup-error-"));
    const runtimeFactory = async () => {
      if (failure.phase === "factory") throw failure.error;
      return {
        run: async (): Promise<never> => {
          throw failure.error;
        },
      };
    };
    const v1 = new ProtocolHost({ send: () => {}, runtimeFactory });
    const host = new ProtocolHost({ send: () => {}, runtimeFactory });
    const reopened = new ProtocolHost({ send: () => {} });
    const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
    const runId = "startup-error";
    try {
      await v1.handle({
        jsonrpc: "2.0",
        id: "init-v1-startup",
        method: "initialize",
        params: {
          protocolVersion: "1.0",
          config: { schemaVersion: 2, name: "demo", agents: { main: {} } },
          configDir: dir,
        },
      });
      const v1Response = await v1.handle({
        jsonrpc: "2.0",
        id: "v1-startup",
        method: "run",
        params: { input: "执行" },
      });
      expect(v1Response).toMatchObject({ error: { data: { coremindCode: failure.code } } });
      await initializeV2(host, dir);
      expect(
        await host.handle({
          jsonrpc: "2.0",
          protocolVersion: "2.0",
          id: "start-error",
          method: "run",
          params: { runId, input: "执行" },
        }),
      ).toMatchObject({ result: { runId, selectedProtocol: "2.0" } });
      const projection = await waitForFinishedProjection(host, runId);
      const expected = {
        status: failure.status,
        finishReason: failure.code,
        error: { code: failure.code },
      };
      expect(projection.outcome).toMatchObject(expected);
      expect(projection.recovery).toMatchObject({
        requiresHuman: failure.code === "unclassified_error",
      });
      const records = await store.read(runId);
      const terminal = records.at(-1)!;
      expect(terminal).toMatchObject({ kind: "finish", payload: { outcome: expected } });
      const events = await host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "startup-events",
        method: "events",
        params: { runId, afterSequence: 0 },
      });
      expect(events).toMatchObject({
        result: {
          events: expect.arrayContaining([
            expect.objectContaining({ eventType: "fact.finish", payload: terminal.payload }),
          ]),
        },
      });
      await host.shutdown();
      await initializeV2(reopened, dir);
      expect((await waitForFinishedProjection(reopened, runId)).outcome).toEqual(
        projection.outcome,
      );
      const evidence = JSON.stringify({ v1Response, projection, records, events });
      expect(evidence).not.toContain("startup-sensitive-value");
      expect(evidence).not.toContain('"stack"');
      expect(evidence).not.toContain('"cause"');
      if (failure.code === "unclassified_error") {
        expect(projection.outcome).toMatchObject({
          error: {
            message: "外部执行返回未分类错误，需人工审计后继续",
            audit: { originalCode: expect.any(String) },
          },
        });
      }
    } finally {
      await Promise.all([v1.shutdown(), host.shutdown(), reopened.shutdown()]);
      expect(path.dirname(path.resolve(dir))).toBe(path.resolve(tmpdir()));
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(["denied", "directory", "factory"] as const)(
    "项目加载 %s：只有完整预检后的明确拒绝保留此前静止状态",
    async (kind) => {
      const dir = await mkdtemp(path.join(tmpdir(), "coremind-host-trust-close-"));
      const entry = path.join(dir, "probe.mjs");
      const factory = vi.fn(async () => {
        throw new CoreMindError("execution_security_violation", "未知工厂资源状态");
      });
      const host = new ProtocolHost({ send: () => {}, runtimeFactory: factory });
      try {
        if (kind === "denied") await writeFile(entry, "export default {};\n", "utf8");
        if (kind === "directory") await mkdir(entry);
        const initialized = await host.handle({
          jsonrpc: "2.0",
          id: "init-trust-close",
          method: "initialize",
          params: {
            protocolVersion: "1.0",
            config: {
              schemaVersion: 2,
              name: "trust-close",
              agents: { main: {} },
              tools: [{ path: "probe.mjs", effect: { operations: ["read"], reversible: true } }],
            },
            configDir: dir,
          },
        });
        expect(initialized).not.toHaveProperty("error");
        let attempt = 0;
        const run = () =>
          host.handle({
            jsonrpc: "2.0",
            id: `trust-close-run-${++attempt}`,
            method: "run",
            params: { input: "执行" },
          });
        expect(await run()).toMatchObject({
          error: { data: { coremindCode: "execution_security_violation" } },
        });
        if (kind === "factory") {
          expect(factory).toHaveBeenCalledTimes(1);
          await writeFile(entry, "export default {};\n", "utf8");
          expect(await run()).toMatchObject({
            error: { data: { coremindCode: "execution_security_violation" } },
          });
        }
        expect(factory).toHaveBeenCalledTimes(kind === "factory" ? 1 : 0);
        await expect(host.shutdown()).resolves.toEqual({
          closed: true,
          quiescent: kind === "denied",
        });
      } finally {
        await host.shutdown();
        expect(path.dirname(path.resolve(dir))).toBe(path.resolve(tmpdir()));
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it.each(["v1", "query", "events", "expired"] as const)(
    "%s 公开出口剥离技能私有数据，保留原始 Store、事实身份和普通字段",
    async (outlet) => {
      const dir = await mkdtemp(path.join(tmpdir(), "coremind-skill-privacy-"));
      const runId = "private-skills";
      const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
      const journal = new RunStateJournal(runId, store);
      const publicTrace = {
        eventId: "private-skills-result",
        runId,
        sequence: 1,
        timestamp: "2026-10-14T00:00:00.000Z",
        event: {
          type: "tool_result" as const,
          agent: "main",
          tool: "load_skill",
          callId: "skill-call",
          isError: false,
        },
      };
      await journal.start({
        configName: "privacy",
        skillSnapshot: { body: "未加载的技能私有正文" },
      });
      const privateTrace = {
        ...publicTrace,
        skillLoad: { id: "private-load-marker", delivery: "reference" },
      };
      await journal.appendFact("event", privateTrace, { eventId: publicTrace.eventId });
      journal.pause({ reason: "process_interrupted", note: "保留普通字段" });
      await journal.flush();
      const original = await store.read(runId);
      const windowedStore = Object.assign(store, {
        readEventWindow: async () => ({
          retainedFromSequence: outlet === "expired" ? 3 : 1,
          latestSequence: 3,
          records: original.filter((record) => outlet !== "expired" || record.sequence === 3),
        }),
      });
      const host = new ProtocolHost({ send: () => {}, runStoreFactory: () => windowedStore });
      try {
        if (outlet === "v1") {
          await host.handle({
            jsonrpc: "2.0",
            id: "initialize",
            method: "initialize",
            params: {
              protocolVersion: "1.0",
              config: { schemaVersion: 2, name: "privacy", agents: { main: {} } },
              configDir: dir,
            },
          });
        } else {
          await initializeV2(host, dir);
        }
        const response = await host.handle({
          jsonrpc: "2.0",
          ...(outlet === "v1" ? {} : { protocolVersion: "2.0" }),
          id: "inspect",
          method: outlet === "v1" ? "inspect_run" : outlet === "query" ? "query" : "events",
          params: outlet === "v1" || outlet === "query" ? { runId } : { runId, afterSequence: 0 },
        });
        const expectedProjection = {
          records: [
            { ...original[0], payload: { configName: "privacy" } },
            { ...original[1], payload: publicTrace },
            original[2],
          ],
          trace: [publicTrace],
        };
        if (outlet === "v1") {
          expect(response).toMatchObject({ result: expectedProjection });
        } else if (outlet === "query") {
          expect(response).toMatchObject({
            result: { derivedFromSequence: 3, projection: expectedProjection },
          });
        } else if (outlet === "expired") {
          expect(response).toMatchObject({
            error: {
              data: {
                coremindCode: "cursor_expired",
                details: { recovery: { derivedFromSequence: 3, projection: expectedProjection } },
              },
            },
          });
        } else {
          expect(response).toMatchObject({
            result: {
              nextCursor: 3,
              events: [
                { sequence: 1, payload: { configName: "privacy" } },
                { sequence: 2, eventId: publicTrace.eventId, payload: publicTrace.event },
                { sequence: 3, payload: original[2]?.payload },
              ],
            },
          });
        }
        expect(JSON.stringify(response)).not.toContain("未加载的技能私有正文");
        expect(JSON.stringify(response)).not.toContain("private-load-marker");
        expect(await store.read(runId)).toEqual(original);
      } finally {
        await host.shutdown();
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it("并发追加事实时查询水位与返回投影来自同一快照", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-query-snapshot-"));
    const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
    const journal = new RunStateJournal("query", store);
    await journal.start({ configName: "demo" });
    await journal.flush();
    const read = store.read.bind(store);
    let reads = 0;
    store.read = async (runId) => {
      const records = await read(runId);
      if (++reads === 1) {
        journal.pause({ reason: "approval" });
        await journal.flush();
      }
      return records;
    };
    const host = new ProtocolHost({ send: () => {}, runStoreFactory: () => store });
    await initializeV2(host, dir);
    const response = await host.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "query",
      method: "query",
      params: { runId: "query" },
    });
    expect(response).toMatchObject({
      result: { derivedFromSequence: 2, projection: { status: "paused" } },
    });
  });

  it("错误恢复输入不会写终态，正确输入仍可恢复", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-resume-precheck-"));
    const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
    const journal = new RunStateJournal("paused", store);
    await journal.start({ configFingerprint: demoFingerprint(), initialPrompt: "original" });
    journal.pause({ reason: "approval" });
    await journal.flush();
    const before = await store.read("paused");
    const factory = vi.fn(async () => ({ run: () => new Promise<never>(() => {}) }));
    const host = new ProtocolHost({ send: () => {}, runtimeFactory: factory });
    await initializeV2(host, dir);
    const resume = (input: string) =>
      host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: input,
        method: "resume",
        params: { runId: "paused", input },
      });
    expect(await resume("wrong")).toMatchObject({
      error: { data: { coremindCode: "resume_input_mismatch" } },
    });
    expect(await store.read("paused")).toEqual(before);
    expect(factory).not.toHaveBeenCalled();
    expect(await resume("original")).toMatchObject({ result: { runId: "paused" } });
  });

  it("关闭等待准入屏障，并阻止准入中的 Runtime 启动", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-shutdown-admission-"));
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const barrier = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const factory = vi.fn(async () => ({ run: () => new Promise<never>(() => {}) }));
    const host = new ProtocolHost({
      send: () => {},
      runtimeFactory: factory,
      runStoreFactory: (directory) =>
        new FileRunStore(directory, {
          beforeBarrier: async () => {
            entered();
            await gate;
          },
        }),
    });
    await initializeV2(host, dir);
    const request = {
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "start",
      method: "run",
      params: { runId: "closing" },
    };
    const starting = host.handle(request);
    await withTimeout(barrier, 2000);
    const closing = host.shutdown();
    release();
    expect(await starting).toMatchObject({ error: { data: { coremindCode: "worker_closed" } } });
    expect(await closing).toEqual({ closed: true, quiescent: true });
    const reopened = new ProtocolHost({ send: () => {}, runtimeFactory: factory });
    await initializeV2(reopened, dir);
    expect(await reopened.handle(request)).toMatchObject({ result: { runId: "closing" } });
    expect(await reopened.handle({ ...request, method: "query" })).toMatchObject({
      result: {
        projection: {
          status: "finished",
          outcome: { status: "failed", finishReason: "worker_closed" },
        },
      },
    });
    expect(await host.handle(request)).toMatchObject({
      error: { data: { coremindCode: "worker_closed" } },
    });
    expect(factory).not.toHaveBeenCalled();
  });

  it("失败终态持久化完成前保持 Worker busy，拒绝新运行抢占收尾", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-failure-finalization-"));
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const writing = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const host = new ProtocolHost({
      send: () => {},
      runStoreFactory: (directory) =>
        new FileRunStore(directory, {
          beforeCommit: async ({ record }) => {
            if (record?.kind === "finish") {
              entered();
              await gate;
            }
          },
        }),
      runtimeFactory: async () => {
        throw new Error("synthetic startup failure");
      },
    });
    await initializeV2(host, dir);
    await host.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "start",
      method: "run",
      params: { runId: "finalizing" },
    });
    await withTimeout(writing, 2000, "未进入失败落盘");
    const nextRun = host.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "next-run",
      method: "run",
      params: { runId: "next-run" },
    });
    try {
      expect(await withTimeout(nextRun, 2_000, "新运行请求未及时拒绝")).toMatchObject({
        error: { data: { coremindCode: "worker_busy" } },
      });
    } finally {
      release();
      await nextRun;
    }
    await vi.waitFor(
      async () => {
        expect(
          await host.handle({
            jsonrpc: "2.0",
            protocolVersion: "2.0",
            id: "query",
            method: "query",
            params: { runId: "finalizing" },
          }),
        ).toMatchObject({
          result: {
            projection: {
              status: "finished",
              outcome: {
                status: "paused",
                finishReason: "unclassified_error",
                error: { code: "unclassified_error" },
              },
            },
          },
        });
      },
      { timeout: 10_000 },
    );
  });

  it.each(["query", "events", "expired"] as const)(
    "%s 公开当前终态前等待旧收尾，响应后立即复用且保留新 owner",
    async (outlet) => {
      const dir = await mkdtemp(path.join(tmpdir(), "coremind-terminal-reuse-"));
      const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
      let releaseFirst!: () => void;
      let releaseSecond!: () => void;
      let markFinished!: () => void;
      let markSecondRunning!: () => void;
      let markTerminalRead!: () => void;
      const firstGate = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      const secondGate = new Promise<void>((resolve) => {
        releaseSecond = resolve;
      });
      const finished = new Promise<void>((resolve) => {
        markFinished = resolve;
      });
      const secondRunning = new Promise<void>((resolve) => {
        markSecondRunning = resolve;
      });
      const terminalRead = new Promise<void>((resolve) => {
        markTerminalRead = resolve;
      });
      const read = store.read.bind(store);
      let observing = false;
      let queryReads = 0;
      store.read = async (runId) => {
        const records = await read(runId);
        if (observing && outlet === "query" && runId === "previous-owner" && ++queryReads === 2) {
          markTerminalRead();
        }
        return records;
      };
      const windowedStore = Object.assign(store, {
        readEventWindow: async (options: {
          runId: string;
          afterSequence: number;
          limit: number;
        }) => {
          const records = await read(options.runId);
          const latestSequence = records.at(-1)!.sequence;
          const retainedFromSequence =
            observing && outlet === "expired" && options.runId === "previous-owner"
              ? latestSequence
              : 1;
          if (observing && outlet !== "query" && options.runId === "previous-owner") {
            markTerminalRead();
          }
          return {
            retainedFromSequence,
            latestSequence,
            records: records
              .filter((record) => record.sequence >= retainedFromSequence)
              .filter((record) => record.sequence > options.afterSequence)
              .slice(0, options.limit),
          };
        },
      });
      let secondSignal: AbortSignal | undefined;
      let historicalPauseSequence = 0;
      const factory = vi.fn(async (options: CoreMindRuntimeOptions) => ({
        run: async () => {
          const first = options.runId === "previous-owner";
          const runtime = await completedParityRuntimeFactory(first)(options);
          const result = await runtime.run();
          if (first) {
            markFinished();
            await firstGate;
          } else {
            const records = await read("next-owner");
            historicalPauseSequence = records.at(-1)!.sequence + 1;
            const journal = new RunStateJournal("next-owner", store, records.at(-1)!.sequence);
            journal.pause({ reason: "approval" });
            await journal.flush();
            const resumedJournal = new RunStateJournal(
              "next-owner",
              store,
              historicalPauseSequence,
            );
            if (outlet === "events") {
              await resumedJournal.appendFact("admission", {
                protocolStart: options.protocolStart,
              });
            } else {
              resumedJournal.resume({ protocolStart: options.protocolStart });
            }
            await resumedJournal.flush();
            secondSignal = options.signal;
            markSecondRunning();
            await secondGate;
          }
          return result;
        },
      }));
      const host = new ProtocolHost({
        send: () => {},
        runtimeFactory: factory,
        runStoreFactory: () => windowedStore,
      });
      const start = (id: string, runId: string, input = "执行") =>
        host.handle({
          jsonrpc: "2.0",
          protocolVersion: "2.0",
          id,
          method: "run",
          params: { runId, input },
        });
      let reading: ReturnType<ProtocolHost["handle"]> | undefined;
      let closing: ReturnType<ProtocolHost["shutdown"]> | undefined;
      try {
        await initializeV2(host, dir);
        expect(await start("first", "previous-owner")).toMatchObject({
          result: { runId: "previous-owner" },
        });
        await withTimeout(finished, 2_000, "旧 Run 未持久化终态");
        expect((await read("previous-owner")).at(-1)?.kind).toBe("finish");
        expect(await withTimeout(start("premature", "premature-owner"), 2_000)).toMatchObject({
          error: { data: { coremindCode: "worker_busy" } },
        });
        expect(await read("premature-owner")).toEqual([]);
        expect(
          await withTimeout(
            host.handle({
              jsonrpc: "2.0",
              protocolVersion: "2.0",
              id: "early-page",
              method: "events",
              params: { runId: "previous-owner", afterSequence: 0, limit: 1 },
            }),
            2_000,
            "不含当前终态的早期页被阻塞",
          ),
        ).toMatchObject({ result: { nextCursor: 1, hasMore: true } });
        let settled = false;
        observing = true;
        reading = host
          .handle({
            jsonrpc: "2.0",
            protocolVersion: "2.0",
            id: "terminal",
            method: outlet === "query" ? "query" : "events",
            params:
              outlet === "query"
                ? { runId: "previous-owner" }
                : { runId: "previous-owner", afterSequence: 0 },
          })
          .then((response) => {
            settled = true;
            return response;
          });
        await withTimeout(terminalRead, 2_000, "终态响应未读取完整快照");
        // 最后一次响应读取完成后再做真实 I/O，让响应续体执行到发布屏障。
        await read("previous-owner");
        expect(settled).toBe(false);
        expect(factory).toHaveBeenCalledTimes(1);
        expect(await read("next-owner")).toEqual([]);
        releaseFirst();
        const published = await withTimeout(reading, 2_000, "旧收尾完成后未交付终态响应");
        const accepted = await withTimeout(start("next", "next-owner"), 2_000);
        expect(accepted).toMatchObject({ result: { runId: "next-owner" } });
        if (outlet === "query") {
          expect(published).toMatchObject({
            result: { projection: { status: "finished", outcome: { status: "succeeded" } } },
          });
        } else if (outlet === "expired") {
          expect(published).toMatchObject({
            error: {
              data: {
                coremindCode: "cursor_expired",
                details: { recovery: { projection: { status: "finished" } } },
              },
            },
          });
        } else {
          expect(published).toMatchObject({
            result: {
              events: expect.arrayContaining([
                expect.objectContaining({ eventType: "fact.finish" }),
              ]),
            },
          });
        }
        await withTimeout(secondRunning, 2_000, "新 owner 未开始运行");
        expect((await read("next-owner")).at(-1)).toMatchObject({
          sequence: historicalPauseSequence + 1,
          kind: outlet === "events" ? "admission" : "resume",
        });
        expect(
          await withTimeout(
            host.handle({
              jsonrpc: "2.0",
              protocolVersion: "2.0",
              id: "historical-pause",
              method: "events",
              params: { runId: "next-owner", afterSequence: historicalPauseSequence - 1, limit: 1 },
            }),
            2_000,
            "最新恢复或准入前的历史 pause 阻塞了当前事件页",
          ),
        ).toMatchObject({
          result: { events: [expect.objectContaining({ eventType: "fact.pause" })] },
        });
        expect(await start("duplicate", "next-owner")).toEqual({ ...accepted, id: "duplicate" });
        expect(await start("conflict", "next-owner", "不同输入")).toMatchObject({
          error: { data: { coremindCode: "run_id_conflict" } },
        });
        expect(await start("competing", "third-owner")).toMatchObject({
          error: { data: { coremindCode: "worker_busy" } },
        });
        expect(await read("third-owner")).toEqual([]);
        expect(factory).toHaveBeenCalledTimes(2);
        closing = host.shutdown();
        let closed = false;
        void closing.then(() => {
          closed = true;
        });
        expect(secondSignal?.aborted).toBe(true);
        await read("next-owner");
        expect(closed).toBe(false);
        releaseSecond();
        await expect(withTimeout(closing, 2_000)).resolves.toEqual({
          closed: true,
          quiescent: true,
        });
      } finally {
        releaseFirst();
        releaseSecond();
        if (reading) await reading;
        if (closing) await closing;
        await host.shutdown();
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it("关闭与终态查询同时等待旧收尾，收敛后拒绝新准入", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-terminal-reuse-close-"));
    const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
    let release!: () => void;
    let markFinished!: () => void;
    let markTerminalRead!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const finished = new Promise<void>((resolve) => {
      markFinished = resolve;
    });
    const terminalRead = new Promise<void>((resolve) => {
      markTerminalRead = resolve;
    });
    const read = store.read.bind(store);
    let observing = false;
    let queryReads = 0;
    store.read = async (runId) => {
      const records = await read(runId);
      if (observing && runId === "closing-previous" && ++queryReads === 2) markTerminalRead();
      return records;
    };
    const factory = vi.fn(async (options: CoreMindRuntimeOptions) => ({
      run: async () => {
        const runtime = await completedParityRuntimeFactory()(options);
        const result = await runtime.run();
        markFinished();
        await gate;
        return result;
      },
    }));
    const host = new ProtocolHost({
      send: () => {},
      runtimeFactory: factory,
      runStoreFactory: () => store,
    });
    let reading: ReturnType<ProtocolHost["handle"]> | undefined;
    let closing: ReturnType<ProtocolHost["shutdown"]> | undefined;
    try {
      await initializeV2(host, dir);
      await host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "first",
        method: "run",
        params: { runId: "closing-previous" },
      });
      await withTimeout(finished, 2_000, "旧 Run 未持久化终态");
      let settled = false;
      observing = true;
      reading = host
        .handle({
          jsonrpc: "2.0",
          protocolVersion: "2.0",
          id: "query",
          method: "query",
          params: { runId: "closing-previous" },
        })
        .then((response) => {
          settled = true;
          return response;
        });
      await withTimeout(terminalRead, 2_000, "终态查询未读取完整快照");
      await read("closing-previous");
      expect(settled).toBe(false);
      closing = host.shutdown();
      let closed = false;
      void closing.then(() => {
        closed = true;
      });
      await read("closing-previous");
      expect(closed).toBe(false);
      expect(settled).toBe(false);
      expect(factory).toHaveBeenCalledTimes(1);
      release();
      expect(await withTimeout(reading, 2_000)).toMatchObject({
        result: { projection: { status: "finished", outcome: { status: "succeeded" } } },
      });
      await expect(withTimeout(closing, 2_000)).resolves.toEqual({ closed: true, quiescent: true });
      expect(
        await host.handle({
          jsonrpc: "2.0",
          protocolVersion: "2.0",
          id: "next",
          method: "run",
          params: { runId: "closing-next" },
        }),
      ).toMatchObject({ error: { data: { coremindCode: "worker_closed" } } });
      expect(await read("closing-next")).toEqual([]);
      expect(factory).toHaveBeenCalledTimes(1);
    } finally {
      release();
      if (reading) await reading;
      if (closing) await closing;
      await host.shutdown();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("准入持久屏障失败时不返回 Handle，也不创建 Runtime", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-admission-barrier-"));
    let creations = 0;
    const host = new ProtocolHost({
      send: () => {},
      runStoreFactory: (directory) =>
        new FileRunStore(directory, {
          beforeBarrier: async () => {
            throw new Error("synthetic barrier failure");
          },
        }),
      runtimeFactory: async () => {
        creations++;
        throw new Error("不得执行");
      },
    });
    await initializeV2(host, dir);
    expect(
      await host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "start",
        method: "run",
        params: { runId: "barrier-failure" },
      }),
    ).toMatchObject({ error: { data: { coremindCode: "durability_barrier_failed" } } });
    expect(creations).toBe(0);
  });
  it("已接受的 Run 即使 Runtime 创建失败仍可查询失败终态", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-admission-failure-"));
    const host = new ProtocolHost({
      send: () => {},
      runtimeFactory: async () => {
        throw new Error("synthetic startup failure");
      },
    });
    await initializeV2(host, dir);
    const started = await host.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "start",
      method: "run",
      params: { runId: "startup-failure", input: "执行" },
    });
    expect(started).toMatchObject({ result: { runId: "startup-failure" } });
    await vi.waitFor(
      async () => {
        expect(
          await host.handle({
            jsonrpc: "2.0",
            protocolVersion: "2.0",
            id: "query",
            method: "query",
            params: { runId: "startup-failure" },
          }),
        ).toMatchObject({
          result: {
            projection: {
              status: "finished",
              outcome: {
                status: "paused",
                finishReason: "unclassified_error",
                error: { code: "unclassified_error" },
              },
            },
          },
        });
      },
      { timeout: 10_000 },
    );
  });

  it("独立恢复操作支持多次暂停并在 Host 重启后去重", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-resume-operations-"));
    const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
    const journal = new RunStateJournal("repeated-resume", store);
    await journal.start({ configName: "demo", configFingerprint: demoFingerprint() });
    journal.pause({ reason: "approval" });
    await journal.flush();
    let starts = 0;
    const factory = async (options: CoreMindRuntimeOptions) => {
      starts++;
      const runtime = await completedParityRuntimeFactory(false)(options);
      return {
        run: async () => {
          const result = await runtime.run();
          const records = await store.read("repeated-resume");
          const paused = new RunStateJournal("repeated-resume", store, records.at(-1)!.sequence);
          paused.pause({ reason: "approval" });
          await paused.flush();
          return result;
        },
      };
    };
    const host = new ProtocolHost({ send: () => {}, runtimeFactory: factory });
    await initializeV2(host, dir);
    const request = (operationId: string, expectedSequence: number) => ({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: operationId,
      method: "resume",
      params: { runId: "repeated-resume", resumeOperation: { operationId, expectedSequence } },
    });
    for (let attempt = 1; attempt <= 3; attempt++) {
      const records = await store.read("repeated-resume");
      const message = request(`resume-${attempt}`, records.at(-1)!.sequence);
      const concurrent = await Promise.all([host.handle(message), host.handle(message)]);
      expect(concurrent).toEqual([
        expect.objectContaining({ result: expect.objectContaining({ runId: "repeated-resume" }) }),
        expect.objectContaining({ result: expect.objectContaining({ runId: "repeated-resume" }) }),
      ]);
      await vi.waitFor(
        async () => {
          expect((await store.read("repeated-resume")).at(-1)?.kind).toBe("pause");
          expect(starts).toBe(attempt);
        },
        { timeout: 10_000 },
      );
      expect(await host.handle(message)).toMatchObject({ result: { runId: "repeated-resume" } });
      expect(starts).toBe(attempt);
      expect(
        await host.handle({ ...message, params: { ...message.params, input: "参数变化" } }),
      ).toMatchObject({ error: { data: { coremindCode: "run_id_conflict" } } });
      const restarted = new ProtocolHost({ send: () => {}, runtimeFactory: factory });
      await initializeV2(restarted, dir);
      expect(await restarted.handle(message)).toMatchObject({
        result: { runId: "repeated-resume" },
      });
      expect(starts).toBe(attempt);
    }
  });
  it("重启 Host 对暂停 Run 验收持久接收并去重，拒绝未知及完成 Run", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-paused-verification-"));
    const runId = "paused-verification";
    try {
      const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
      const journal = new RunStateJournal(runId, store);
      await journal.start({ configName: "host-verification" });
      journal.pause({ outcome: { status: "paused", finishReason: "verification_required" } });
      await journal.flush();
      const command = {
        schemaVersion: 1,
        type: "verification",
        controlId: "verify-control",
        runId,
        requestId: "request-1",
        candidateSha256: "a".repeat(64),
        decision: "accept",
        feedback: "",
      };
      const first = new ProtocolHost({ send: () => {} });
      await initializeV2(first, dir);
      const control = (host: ProtocolHost, params: unknown) =>
        host.handle({
          jsonrpc: "2.0",
          protocolVersion: "2.0",
          id: "verify",
          method: "control",
          params,
        });
      expect(await control(first, command)).toMatchObject({ result: { status: "accepted" } });
      const restarted = new ProtocolHost({ send: () => {} });
      await initializeV2(restarted, dir);
      expect(await control(restarted, command)).toMatchObject({
        result: { status: "duplicate", duplicateOf: "accepted" },
      });
      expect(await control(restarted, { ...command, feedback: "不同指纹" })).toMatchObject({
        result: { status: "conflict" },
      });
      expect(await control(restarted, { ...command, runId: "unknown-run" })).toMatchObject({
        error: { data: { coremindCode: "unknown_run" } },
      });
      const finished = new RunStateJournal("finished-verification", store);
      await finished.start({ configName: "host-verification" });
      finished.finish({ outcome: { status: "succeeded", finishReason: "completed" } });
      await finished.flush();
      expect(
        await control(restarted, { ...command, runId: "finished-verification" }),
      ).toMatchObject({ error: { data: { coremindCode: "control_unavailable" } } });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("v1 初始化明确拒绝宿主验收配置", async () => {
    const host = new ProtocolHost({ send: () => {} });
    const response = await host.handle({
      jsonrpc: "2.0",
      id: "v1",
      method: "initialize",
      params: {
        protocolVersion: "1.0",
        config: {
          schemaVersion: 2,
          name: "host",
          agents: { main: {} },
          loop: {
            execute: { agent: "main", input: "任务" },
            repair: { agent: "main", input: "修复" },
            verify: { mode: "host" },
          },
        },
        configDir: await mkdtemp(path.join(tmpdir(), "coremind-host-config-")),
      },
    });
    expect(response).toMatchObject({
      error: { data: { coremindCode: "protocol_capability_missing" } },
    });
  });
  it.each(["run", "chat"] as const)(
    "v2 %s 保留宿主验收配置并转发专用通知，不进入普通 trace",
    async (method) => {
      const messages: unknown[] = [];
      const request = {
        schemaVersion: 1 as const,
        runId: "verify-run",
        requestId: "verify-1",
        stepId: "step-1",
        iteration: 1,
        candidateSha256: "a".repeat(64),
        candidate: "私有候选",
      };
      const host = new ProtocolHost({
        send: (message) => messages.push(message),
        runtimeFactory: async (options) => ({
          run: () => {
            expect(options.config.loop?.verify.mode).toBe("host");
            options.onVerification?.(request);
            return new Promise<never>(() => {});
          },
        }),
      });
      const initialized = await host.handle({
        jsonrpc: "2.0",
        id: "init",
        method: "initialize",
        params: {
          protocolRange: { minVersion: "2.0", maxVersion: "2.0" },
          config: {
            schemaVersion: 2,
            name: "verify",
            agents: { main: {} },
            loop: {
              execute: { agent: "main", input: "任务" },
              repair: { agent: "main", input: "修复" },
              verify: { mode: "host" },
            },
          },
          configDir: await mkdtemp(path.join(tmpdir(), "coremind-host-config-")),
        },
      });
      expect(initialized).toMatchObject({
        result: { serverCapabilities: expect.arrayContaining(["hostVerification"]) },
      });
      const handle = await host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "run",
        method,
        params: {
          runId: request.runId,
          ...(method === "chat" ? { agent: "main", message: "任务" } : {}),
        },
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(handle).toMatchObject({
        result: { availableControls: expect.arrayContaining(["verification"]) },
      });
      expect(messages).toEqual([
        { jsonrpc: "2.0", protocolVersion: "2.0", method: "verification_request", params: request },
      ]);
    },
  );
  it("v1 initialize 保留兼容入口并返回非错误迁移提示", async () => {
    const host = new ProtocolHost({ send: () => {} });

    const response = await host.handle({
      jsonrpc: "2.0",
      id: "init-v1",
      method: "initialize",
      params: {
        protocolVersion: "1.0",
        config: { schemaVersion: 2, name: "demo", agents: { main: {} } },
        configDir: await mkdtemp(path.join(tmpdir(), "coremind-host-config-")),
      },
    });

    expect(response).toMatchObject({
      result: {
        protocolVersion: "1.0",
        migration: {
          recommendedProtocol: "2.0",
          v1SupportedThrough: "0.4.x",
          earliestRemoval: "0.5.0",
        },
      },
    });
    expect(response).not.toHaveProperty("error");
  });

  it("v1 与 v2 run 映射到同一 Runtime 核心输入", async () => {
    const parityDir = await mkdtemp(path.join(tmpdir(), "coremind-input-parity-"));
    const captured: CoreMindRuntimeOptions[] = [];
    const runtimeFactory = async (options: CoreMindRuntimeOptions) => {
      captured.push(options);
      return { run: () => new Promise<never>(() => {}) };
    };
    const config = { schemaVersion: 2 as const, name: "parity", agents: { main: {} } };
    const v1 = new ProtocolHost({ send: () => {}, runtimeFactory });
    const v2 = new ProtocolHost({ send: () => {}, runtimeFactory });
    await v1.handle({
      jsonrpc: "2.0",
      id: "init-v1-parity",
      method: "initialize",
      params: { protocolVersion: "1.0", config, configDir: parityDir, cwd: "." },
    });
    await initializeV2With(v2, { config, configDir: parityDir, cwd: "." });

    v1.accept({
      jsonrpc: "2.0",
      id: "run-v1-parity",
      method: "run",
      params: { runId: "parity-run", input: "同一输入" },
    });
    await v2.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "run-v2-parity",
      method: "run",
      params: { runId: "parity-run", input: "同一输入" },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(captured).toHaveLength(2);
    expect(coreRuntimeInput(captured[1]!)).toEqual(coreRuntimeInput(captured[0]!));
    expect(captured[0]!.protocolStart).toBeUndefined();
    expect(captured[1]!.protocolStart).toMatchObject({
      protocolVersion: "2.0",
      method: "run",
    });
  });

  it("v1 与 v2 对共同 Fact、Outcome 和 RecoveryDecision 保持等价", async () => {
    const v1Dir = await mkdtemp(path.join(tmpdir(), "coremind-protocol-v1-parity-"));
    const v2Dir = await mkdtemp(path.join(tmpdir(), "coremind-protocol-v2-parity-"));
    const runId = "completed-parity-run";
    const runtimeFactory = completedParityRuntimeFactory();
    const v1 = new ProtocolHost({ send: () => {}, runtimeFactory });
    const v2 = new ProtocolHost({ send: () => {}, runtimeFactory });
    const config = { schemaVersion: 2 as const, name: "parity", agents: { main: {} } };
    try {
      await v1.handle({
        jsonrpc: "2.0",
        id: "init-v1-completed-parity",
        method: "initialize",
        params: { protocolVersion: "1.0", config, configDir: v1Dir, cwd: v1Dir },
      });
      await initializeV2With(v2, { config, configDir: v2Dir, cwd: v2Dir });

      const v1Response = await v1.handle({
        jsonrpc: "2.0",
        id: "run-v1-completed-parity",
        method: "run",
        params: { runId, input: "同一输入" },
      });
      await v2.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "run-v2-completed-parity",
        method: "run",
        params: { runId, input: "同一输入" },
      });
      const v2Projection = await waitForFinishedProjection(v2, runId);
      const v1Records = await new FileRunStore(path.join(v1Dir, ".coremind", "runs")).read(runId);
      const v2Records = await new FileRunStore(path.join(v2Dir, ".coremind", "runs")).read(runId);

      const v1Result = (
        v1Response as {
          result: { outcome: unknown; snapshot: { resumable: boolean } };
        }
      ).result;
      expect(v2Projection.outcome).toEqual(v1Result.outcome);
      expect(v2Projection.recovery).toEqual({
        resumable: v1Result.snapshot.resumable,
        requiresHuman: false,
      });
      expect(commonProtocolFacts(v2Records)).toEqual(commonProtocolFacts(v1Records));
    } finally {
      rmSync(v1Dir, { recursive: true, force: true });
      rmSync(v2Dir, { recursive: true, force: true });
    }
  });

  it("显式协商 v2 并返回服务器能力、schema fingerprint 与迁移提示", async () => {
    const host = new ProtocolHost({ send: () => {} });

    const response = await host.handle({
      jsonrpc: "2.0",
      id: "init-v2",
      method: "initialize",
      params: {
        protocolRange: {
          minVersion: PROTOCOL_V2_VERSION,
          maxVersion: PROTOCOL_V2_VERSION,
        },
        capabilities: ["typedEvents", "controlInbox", "projectionQuery"],
        config: {
          schemaVersion: 2,
          name: "demo",
          agents: { main: {}, reader: {} },
          defaultAgent: "reader",
        },
        configDir: await mkdtemp(path.join(tmpdir(), "coremind-host-config-")),
      },
    });

    expect(response).toEqual({
      jsonrpc: "2.0",
      id: "init-v2",
      result: {
        selectedProtocol: "2.0",
        runtime: "node",
        warnings: [],
        serverCapabilities: [
          "runHandle",
          "resumeOperations",
          "typedEvents",
          "cursorResume",
          "controlInbox",
          "projectionQuery",
          "checkpointOperations",
          "dynamicTools",
          "hostVerification",
          "projectCodeTrust",
          "defaultChatAgent:reader",
        ],
        schemaFingerprint: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
        migration: {
          v1Supported: true,
          v1SupportedThrough: "0.4.x",
          earliestRemoval: "0.5.0",
        },
      },
    });
  });

  it("v2 Checkpoint 公开 list/create/diff/restore 且写操作按 operationId 幂等", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-protocol-v2-checkpoint-"));
    const runId = "checkpoint-run";
    const workspace = path.join(dir, "workspace");
    const alias = path.join(dir, "alias");
    const target = path.join(workspace, "result.txt");
    try {
      await mkdir(workspace);
      await symlink(workspace, alias, process.platform === "win32" ? "junction" : "dir");
      await writeFile(target, "修改前", "utf8");
      const store = new FileRunStore(path.join(workspace, ".coremind", "runs"));
      const journal = new RunStateJournal(runId, store);
      await journal.start({ configName: "checkpoint" });
      const host = new ProtocolHost({ send: () => {} });
      await initializeV2(host, alias);
      const request = (id: string, params: Record<string, unknown>) =>
        host.handle({
          jsonrpc: "2.0",
          protocolVersion: "2.0",
          id,
          method: "checkpoint",
          params: { schemaVersion: 1, runId, ...params },
        });

      const created = await request("create", {
        action: "create",
        operationId: "create-1",
        path: "result.txt",
      });
      const duplicateCreate = await request("create-duplicate", {
        action: "create",
        operationId: "create-1",
        path: target,
      });
      const checkpointId = (created as { result: { checkpoint: { checkpointId: string } } }).result
        .checkpoint.checkpointId;
      const listed = await request("list", { action: "list" });

      await writeFile(target, Buffer.alloc(10 * 1024 * 1024 + 1));
      const listedAfterTargetGrew = await request("list-grown-target", { action: "list" });
      const oversizedDiff = await request("diff-grown-target", {
        action: "diff",
        checkpointId,
        checkpointVersion: 1,
      });

      await writeFile(target, "修改后", "utf8");
      const currentSha256 = createHash("sha256").update("修改后").digest("hex");
      const diff = await request("diff", {
        action: "diff",
        checkpointId,
        checkpointVersion: 1,
      });
      expect(diff).not.toHaveProperty("result.unifiedDiff");
      const rejectedRestore = await request("restore-mismatch", {
        action: "restore",
        operationId: "restore-mismatch",
        checkpointId,
        checkpointVersion: 1,
        confirm: true,
        expectedCurrent: { existed: true, sha256: "0".repeat(64) },
      });
      const restored = await request("restore", {
        action: "restore",
        operationId: "restore-1",
        checkpointId,
        checkpointVersion: 1,
        confirm: true,
        expectedCurrent: { sha256: currentSha256, existed: true },
      });
      const duplicateRestore = await request("restore-duplicate", {
        action: "restore",
        operationId: "restore-1",
        checkpointId,
        checkpointVersion: 1,
        confirm: true,
        expectedCurrent: { existed: true, sha256: currentSha256 },
      });

      expect(created).toMatchObject({
        result: {
          action: "create",
          operationId: "create-1",
          status: "applied",
          checkpoint: { checkpointVersion: 1, runId, path: "result.txt" },
        },
      });
      expect(duplicateCreate).toMatchObject({ result: { status: "duplicate" } });
      expect(JSON.stringify(listed)).not.toContain("snapshotFile");
      expect(listed).toMatchObject({
        result: {
          action: "list",
          runId,
          checkpoints: [{ checkpointId, path: "result.txt" }],
        },
      });
      expect(listedAfterTargetGrew).toMatchObject({
        result: { action: "list", runId, checkpoints: [{ checkpointId }] },
      });
      expect(oversizedDiff).toMatchObject({
        error: { data: { coremindCode: "checkpoint_too_large" } },
      });
      expect(diff).toMatchObject({
        result: {
          action: "diff",
          runId,
          checkpointId,
          changed: true,
          current: { existed: true, sha256: currentSha256 },
        },
      });
      expect(rejectedRestore).toMatchObject({
        error: { data: { coremindCode: "checkpoint_conflict" } },
      });
      expect(restored).toMatchObject({
        result: { action: "restore", operationId: "restore-1", status: "applied" },
      });
      expect(duplicateRestore).toMatchObject({ result: { status: "duplicate" } });
      expect(await readFile(target, "utf8")).toBe("修改前");
      await writeFile(
        path.join(workspace, ".coremind", "checkpoints", runId, `${checkpointId}.json`),
        "损坏的快照",
        "utf8",
      );
      await expect(
        request("create-corrupt-duplicate", {
          action: "create",
          operationId: "create-1",
          path: target,
        }),
      ).resolves.toMatchObject({
        error: { data: { coremindCode: "checkpoint_corrupt" } },
      });
      await expect(request("list-corrupt", { action: "list" })).resolves.toMatchObject({
        error: { data: { coremindCode: "checkpoint_corrupt" } },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("v2 Checkpoint 写与不同 Run start 共用 Worker 单写者 transition", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-protocol-v2-checkpoint-race-"));
    const checkpointRunId = "checkpoint-race-run";
    const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
    const journal = new RunStateJournal(checkpointRunId, store);
    await journal.start({ configName: "checkpoint-race" });
    await journal.flush();
    await writeFile(path.join(dir, "result.txt"), "原始内容", "utf8");

    let releaseCheckpointRead = () => {};
    const checkpointReadGate = new Promise<void>((resolve) => {
      releaseCheckpointRead = resolve;
    });
    let markCheckpointRead = () => {};
    const checkpointReadStarted = new Promise<void>((resolve) => {
      markCheckpointRead = resolve;
    });
    const read = store.read.bind(store);
    let delayCheckpointRead = true;
    store.read = async (runId) => {
      if (runId === checkpointRunId && delayCheckpointRead) {
        delayCheckpointRead = false;
        markCheckpointRead();
        await checkpointReadGate;
      }
      return read(runId);
    };

    let runtimeCreations = 0;
    let markRuntimeCreated = () => {};
    const runtimeCreated = new Promise<void>((resolve) => {
      markRuntimeCreated = resolve;
    });
    let completeRun = () => {};
    const runGate = new Promise<void>((resolve) => {
      completeRun = resolve;
    });
    const baseRuntimeFactory = completedParityRuntimeFactory();
    const host = new ProtocolHost({
      send: () => {},
      runStoreFactory: () => store,
      runtimeFactory: async (options) => {
        runtimeCreations += 1;
        markRuntimeCreated();
        const base = await baseRuntimeFactory(options);
        return {
          run: async () => {
            await runGate;
            return base.run();
          },
        };
      },
    });

    try {
      await initializeV2With(host, {
        config: { schemaVersion: 2, name: "checkpoint-race", agents: { main: {} } },
        configDir: dir,
        cwd: dir,
      });
      const checkpoint = host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "checkpoint-race",
        method: "checkpoint",
        params: {
          schemaVersion: 1,
          action: "create",
          operationId: "checkpoint-race-operation",
          runId: checkpointRunId,
          path: "result.txt",
        },
      });
      await checkpointReadStarted;
      const start = host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "start-race",
        method: "run",
        params: { runId: "competing-run", input: "不能与 Checkpoint 写重叠" },
      });

      await expect(
        Promise.race([
          runtimeCreated.then(() => "started"),
          new Promise<string>((resolve) => setTimeout(() => resolve("blocked"), 50)),
        ]),
      ).resolves.toBe("blocked");
      expect(runtimeCreations).toBe(0);

      releaseCheckpointRead();
      await expect(checkpoint).resolves.toMatchObject({ result: { status: "applied" } });
      await expect(start).resolves.toMatchObject({ result: { runId: "competing-run" } });
      expect(runtimeCreations).toBe(1);
      completeRun();
      await waitForFinishedProjection(host, "competing-run");
    } finally {
      releaseCheckpointRead();
      completeRun();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("v2 动态工具只注册声明，并显式区分结果 duplicate/conflict/unknown/late", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-protocol-v2-tools-"));
    const sent: unknown[] = [];
    let runtimeOptions: CoreMindRuntimeOptions | undefined;
    let completeRun = () => {};
    let releaseFirstPersistence = () => {};
    const firstPersistence = new Promise<void>((resolve) => {
      releaseFirstPersistence = resolve;
    });
    const baseRuntimeFactory = completedParityRuntimeFactory();
    const activeTool = async () => {
      for (let attempt = 0; attempt < 100; attempt++) {
        const tool = runtimeOptions?.toolDefinitions?.[0];
        if (tool) return tool;
        await new Promise((resolve) => setTimeout(resolve, 1));
      }
      throw new Error("等待 v2 动态工具注册到 Runtime 超时");
    };
    const host = new ProtocolHost({
      send: (message) => sent.push(message),
      runtimeFactory: async (options) => {
        runtimeOptions = options;
        const base = await baseRuntimeFactory(options);
        return {
          persistProtocolToolResultFact: async () => firstPersistence,
          run: async () => {
            await new Promise<void>((resolve) => {
              completeRun = resolve;
            });
            return base.run();
          },
        };
      },
    });
    await initializeV2With(host, {
      config: { schemaVersion: 2, name: "tools", agents: { main: {} } },
      configDir: dir,
      cwd: dir,
    });
    const definition = {
      schemaVersion: 1,
      registrationId: "registration-1",
      definitionVersion: 1,
      toolId: "lookup-record",
      name: "lookup_record",
      description: "读取一条记录",
      parameters: { type: "object", properties: { id: { type: "string" } } },
      effect: { operations: ["read"], reversible: true },
      capability: {
        effect: "none",
        replay: "safe",
        concurrency: "parallel",
        checkpoint: "none",
        durability: "ordinary",
      },
    } as const;
    const register = (id: string, params: unknown) =>
      host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id,
        method: "tool_register",
        params,
      });
    const withReverseLocaleCompare = async <T>(operation: () => Promise<T>): Promise<T> => {
      const original = String.prototype.localeCompare;
      String.prototype.localeCompare = function (this: string, other: string): number {
        const left = String(this);
        return left < other ? 1 : left > other ? -1 : 0;
      };
      try {
        return await operation();
      } finally {
        String.prototype.localeCompare = original;
      }
    };

    const registered = await register("register", definition);
    const duplicateRegistration = await withReverseLocaleCompare(() =>
      register("register-duplicate", definition),
    );
    const conflictingRegistration = await register("register-conflict", {
      ...definition,
      description: "不同定义",
    });
    const secondRegistration = await register("register-second", {
      ...definition,
      registrationId: "0-registration",
      toolId: "other-record",
      name: "other_record",
    });
    const invalidRegistration = await register("register-invalid", {
      ...definition,
      registrationId: "registration-invalid",
      toolId: "unsafe-network",
      name: "unsafe_network",
      effect: { operations: ["network"], reversible: false },
    });
    const started = await withReverseLocaleCompare(() =>
      host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "start-tools",
        method: "run",
        params: { runId: "tool-run", input: "执行工具" },
      }),
    );
    expect(started).toMatchObject({ result: { runId: "tool-run" } });
    const tool = await activeTool();
    const call = Promise.resolve(tool.execute({ id: "42" }, { callId: "call-1" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const result = (id: string, params: Record<string, unknown>) =>
      host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id,
        method: "tool_result",
        params: {
          schemaVersion: 1,
          resultId: "result-1",
          runId: "tool-run",
          callId: "call-1",
          registrationId: "registration-1",
          ...params,
        },
      });
    const acceptedRequest = result("result", { result: { value: 42 } });
    await expect(
      Promise.race([
        acceptedRequest.then(() => "accepted"),
        new Promise<string>((resolve) => setTimeout(() => resolve("blocked"), 25)),
      ]),
    ).resolves.toBe("blocked");
    releaseFirstPersistence();
    const accepted = await acceptedRequest;
    const duplicate = await result("result-duplicate", { result: { value: 42 } });
    const conflict = await result("result-conflict", { result: { value: 43 } });
    const unknown = await result("result-unknown", {
      resultId: "result-unknown",
      callId: "call-unknown",
      result: null,
    });

    const controller = new AbortController();
    const cancelledCall = Promise.resolve(
      tool.execute({ id: "late" }, { callId: "call-late", signal: controller.signal }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    await expect(cancelledCall).rejects.toThrow(/中止/);
    expect(sent).toContainEqual({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      method: "tool_cancel",
      params: {
        schemaVersion: 1,
        runId: "tool-run",
        callId: "call-late",
        registrationId: "registration-1",
        toolId: "lookup-record",
        reason: "aborted",
      },
    });
    const cancelledConflict = await result("result-cancelled", {
      resultId: "result-late",
      callId: "call-late",
      result: null,
    });

    expect(registered).toMatchObject({ result: { status: "registered" } });
    expect(duplicateRegistration).toMatchObject({ result: { status: "duplicate" } });
    expect(conflictingRegistration).toMatchObject({ result: { status: "conflict" } });
    expect(secondRegistration).toMatchObject({ result: { status: "registered" } });
    expect(invalidRegistration).toMatchObject({
      error: { data: { coremindCode: "invalid_tool" } },
    });
    expect(
      runtimeOptions?.protocolStart?.toolRegistrations?.map(({ registrationId }) => registrationId),
    ).toEqual(["0-registration", "registration-1"]);
    expect(sent).toContainEqual(
      expect.objectContaining({
        protocolVersion: "2.0",
        method: "tool_call",
        params: expect.objectContaining({
          runId: "tool-run",
          callId: "call-1",
          registrationId: "registration-1",
          toolId: "lookup-record",
          argumentsFingerprint: expect.stringMatching(/^sha256:[0-9a-f]{64}$/),
        }),
      }),
    );
    expect(accepted).toMatchObject({ result: { status: "accepted" } });
    expect(duplicate).toMatchObject({ result: { status: "duplicate" } });
    expect(conflict).toMatchObject({ result: { status: "conflict" } });
    expect(unknown).toMatchObject({ result: { status: "unknown" } });
    expect(cancelledConflict).toMatchObject({ result: { status: "conflict" } });
    await expect(call).resolves.toEqual({ value: 42 });

    completeRun();
    await waitForFinishedProjection(host, "tool-run");
    expect(protocolV2IdempotencySizes(host)).toEqual({ starts: 0, calls: 0, results: 0 });
    runtimeOptions = undefined;
    await host.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "start-tools-second-run",
      method: "run",
      params: { runId: "tool-run-second", input: "复用上游 CallId" },
    });
    const secondTool = await activeTool();
    const secondCall = Promise.resolve(secondTool.execute({ id: "43" }, { callId: "call-1" }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const secondResult = await host.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "result-second-run",
      method: "tool_result",
      params: {
        schemaVersion: 1,
        resultId: "result-second-run",
        runId: "tool-run-second",
        callId: "call-1",
        registrationId: "registration-1",
        result: { value: 43 },
      },
    });
    expect(secondResult).toMatchObject({ result: { status: "accepted" } });
    await expect(secondCall).resolves.toEqual({ value: 43 });
    completeRun();
    await waitForFinishedProjection(host, "tool-run-second");
    expect(protocolV2IdempotencySizes(host)).toEqual({ starts: 0, calls: 0, results: 0 });
    rmSync(dir, { recursive: true, force: true });
  });

  it("v2 工具结果在 Worker 重启后区分 unknown 与 late", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-protocol-v2-tool-recovery-"));
    const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
    try {
      const host = new ProtocolHost({ send: () => {} });
      await initializeV2(host, dir);
      const definition = {
        schemaVersion: 1,
        definitionVersion: 1,
        description: "恢复后的声明式工具",
        parameters: { type: "object" },
        effect: { operations: ["read"], reversible: true },
        capability: {
          effect: "none",
          replay: "safe",
          concurrency: "parallel",
          checkpoint: "none",
          durability: "ordinary",
        },
      } as const;
      const registered = await host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "register:registration-1",
        method: "tool_register",
        params: {
          ...definition,
          registrationId: "registration-1",
          toolId: "lookup-record",
          name: "lookup_record",
        },
      });
      const definitionFingerprint = (registered as { result?: { definitionFingerprint?: string } })
        .result?.definitionFingerprint;
      expect(definitionFingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
      await host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "register:registration-wrong",
        method: "tool_register",
        params: {
          ...definition,
          registrationId: "registration-wrong",
          toolId: "other-record",
          name: "other_record",
        },
      });
      for (const [runId, committed] of [
        ["tool-unknown-run", false],
        ["tool-late-run", true],
        ["tool-duplicate-run", true],
      ] as const) {
        const journal = new RunStateJournal(runId, store);
        await journal.start({
          configName: "tool-recovery",
          protocolStart: {
            protocolVersion: "2.0",
            method: "run",
            fingerprint: `${runId}:start`,
            acceptedAt: "2026-08-30T00:00:00.000Z",
            toolRegistrations: [
              {
                registrationId: "registration-1",
                toolId: "lookup-record",
                name: "lookup_record",
                definitionFingerprint: definitionFingerprint!,
              },
            ],
          },
        });
        journal.event({
          eventId: `${runId}:call`,
          runId,
          sequence: 1,
          timestamp: "2026-08-30T00:00:00.000Z",
          event: {
            type: "tool_call",
            agent: "main",
            tool: "lookup_record",
            args: { id: "42" },
            callId: "persisted-call",
            idempotencyKey: `${runId}:persisted-call`,
          },
        });
        if (committed) {
          journal.event({
            eventId: `${runId}:receipt`,
            runId,
            sequence: 2,
            timestamp: "2026-08-30T00:00:01.000Z",
            event: {
              type: "effect_receipt",
              tool: "lookup_record",
              idempotencyKey: `${runId}:persisted-call`,
              status: "committed",
            },
          });
        }
        if (runId === "tool-duplicate-run") {
          const params = {
            schemaVersion: 1 as const,
            resultId: `${runId}:result`,
            runId,
            callId: "persisted-call",
            registrationId: "registration-1",
            result: null,
          };
          journal.event({
            eventId: `${runId}:result`,
            runId,
            sequence: committed ? 3 : 2,
            timestamp: "2026-08-30T00:00:02.000Z",
            event: {
              type: "tool_result",
              agent: "main",
              tool: "lookup_record",
              isError: false,
              callId: "persisted-call",
              idempotencyKey: `${runId}:persisted-call`,
            },
            protocolToolResult: {
              schemaVersion: 1,
              resultId: params.resultId,
              runId,
              callId: params.callId,
              registrationId: params.registrationId,
              requestFingerprint: canonicalSha256(params),
            },
          });
        }
        await journal.flush();
      }
      const result = (runId: string, registrationId = "registration-1") =>
        host.handle({
          jsonrpc: "2.0",
          protocolVersion: "2.0",
          id: runId,
          method: "tool_result",
          params: {
            schemaVersion: 1,
            resultId: `${runId}:result`,
            runId,
            callId: "persisted-call",
            registrationId,
            result: null,
          },
        });

      await expect(result("tool-unknown-run")).resolves.toMatchObject({
        result: { status: "unknown" },
      });
      await expect(result("tool-late-run")).resolves.toMatchObject({
        result: { status: "late" },
      });
      await expect(result("tool-late-run", "registration-wrong")).resolves.toMatchObject({
        result: { status: "conflict" },
      });
      await expect(result("tool-duplicate-run")).resolves.toMatchObject({
        result: { status: "duplicate" },
      });
      await expect(
        host.handle({
          jsonrpc: "2.0",
          protocolVersion: "2.0",
          id: "tool-duplicate-run:conflict",
          method: "tool_result",
          params: {
            schemaVersion: 1,
            resultId: "tool-duplicate-run:result",
            runId: "tool-duplicate-run",
            callId: "persisted-call",
            registrationId: "registration-1",
            result: { changed: true },
          },
        }),
      ).resolves.toMatchObject({ result: { status: "conflict" } });

      let changedRuntimeCreations = 0;
      const changedIdentityHost = new ProtocolHost({
        send: () => {},
        runtimeFactory: async () => {
          changedRuntimeCreations += 1;
          return { run: async () => Promise.reject(new Error("不应恢复身份漂移的 Run")) };
        },
      });
      await initializeV2(changedIdentityHost, dir);
      await changedIdentityHost.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "register:changed-identity",
        method: "tool_register",
        params: {
          ...definition,
          registrationId: "registration-1",
          toolId: "lookup-record-v2",
          name: "lookup_record",
          parameters: { type: "object", properties: { key: { type: "string" } } },
        },
      });
      await expect(
        changedIdentityHost.handle({
          jsonrpc: "2.0",
          protocolVersion: "2.0",
          id: "changed-identity-result",
          method: "tool_result",
          params: {
            schemaVersion: 1,
            resultId: "changed-identity-result",
            runId: "tool-late-run",
            callId: "persisted-call",
            registrationId: "registration-1",
            result: null,
          },
        }),
      ).resolves.toMatchObject({ result: { status: "conflict" } });
      await expect(
        changedIdentityHost.handle({
          jsonrpc: "2.0",
          protocolVersion: "2.0",
          id: "changed-identity-duplicate-result",
          method: "tool_result",
          params: {
            schemaVersion: 1,
            resultId: "tool-duplicate-run:result",
            runId: "tool-duplicate-run",
            callId: "persisted-call",
            registrationId: "registration-1",
            result: null,
          },
        }),
      ).resolves.toMatchObject({ result: { status: "conflict" } });
      await expect(
        changedIdentityHost.handle({
          jsonrpc: "2.0",
          protocolVersion: "2.0",
          id: "resume:changed-identity",
          method: "resume",
          params: { runId: "tool-unknown-run", input: "恢复执行" },
        }),
      ).resolves.toMatchObject({ error: { data: { coremindCode: "run_id_conflict" } } });
      expect(changedRuntimeCreations).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("v2 连接拒绝混用 v1 request envelope", async () => {
    const host = new ProtocolHost({ send: () => {} });
    await host.handle({
      jsonrpc: "2.0",
      id: "init-v2",
      method: "initialize",
      params: {
        protocolRange: { minVersion: "2.0", maxVersion: "2.0" },
        config: { schemaVersion: 2, name: "demo", agents: { main: {} } },
        configDir: await mkdtemp(path.join(tmpdir(), "coremind-host-config-")),
      },
    });

    const response = await host.handle({
      jsonrpc: "2.0",
      id: "mixed-run",
      method: "run",
      params: { input: "不能降级" },
    });

    expect(response).toEqual({
      jsonrpc: "2.0",
      id: "mixed-run",
      error: {
        code: -32_601,
        message: "v2 连接不能混用 v1 request envelope",
        data: { coremindCode: "protocol_version_mixed" },
      },
    });
  });

  it("v2 run 在后台任务完成前返回 RunHandle", async () => {
    const neverCompletes = new Promise<never>(() => {});
    const host = new ProtocolHost({
      send: () => {},
      runtimeFactory: async () => ({ run: () => neverCompletes }),
    });
    await host.handle({
      jsonrpc: "2.0",
      id: "init-v2",
      method: "initialize",
      params: {
        protocolRange: { minVersion: "2.0", maxVersion: "2.0" },
        config: { schemaVersion: 2, name: "demo", agents: { main: {} } },
        configDir: await mkdtemp(path.join(tmpdir(), "coremind-host-config-")),
      },
    });

    const response = await withTimeout(
      host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "run-v2",
        method: "run",
        params: { runId: "run-v2-1", input: "长程任务" },
      }),
      2_000,
    );

    expect(response).toMatchObject({
      jsonrpc: "2.0",
      id: "run-v2",
      result: {
        runId: "run-v2-1",
        acceptedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
        initialCursor: 0,
        selectedProtocol: "2.0",
        availableControls: [
          "cancel",
          "approval",
          "steering",
          "follow_up",
          "delegation_disposition",
          "verification",
        ],
      },
    });
  });

  it("相同 RunId 与输入重复 start 时幂等返回同一 RunHandle", async () => {
    let starts = 0;
    const host = new ProtocolHost({
      send: () => {},
      runtimeFactory: async () => ({
        run: () => {
          starts += 1;
          return new Promise<never>(() => {});
        },
      }),
    });
    await host.handle({
      jsonrpc: "2.0",
      id: "init-v2",
      method: "initialize",
      params: {
        protocolRange: { minVersion: "2.0", maxVersion: "2.0" },
        config: { schemaVersion: 2, name: "demo", agents: { main: {} } },
        configDir: await mkdtemp(path.join(tmpdir(), "coremind-host-config-")),
      },
    });
    const start = (id: string, runId = "stable-run", input = "同一任务") =>
      host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id,
        method: "run",
        params: { runId, input },
      });

    const first = await start("start-1");
    await new Promise((resolve) => setTimeout(resolve, 10));
    const duplicate = await start("start-2");
    const competing = await start("start-competing", "competing-run", "另一个任务");

    expect({ first: (first as { result?: unknown }).result, duplicate, starts }).toEqual({
      first: (duplicate as { result?: unknown }).result,
      duplicate: {
        jsonrpc: "2.0",
        id: "start-2",
        result: (first as { result?: unknown }).result,
      },
      starts: 1,
    });
    expect(competing).toMatchObject({
      error: { data: { coremindCode: "worker_busy" } },
    });
  });

  it("v2 control 返回 Runtime ControlInbox 的持久回执", async () => {
    const accepted: unknown[] = [];
    let aborted = false;
    const host = new ProtocolHost({
      send: () => {},
      runtimeFactory: async (options) => {
        options.signal?.addEventListener("abort", () => {
          aborted = true;
        });
        return {
          run: () => new Promise<never>(() => {}),
          acceptControl: async (command) => {
            accepted.push(command);
            const applied = await options.applyControl!(command);
            if (typeof applied === "object" && applied.status === "applied") {
              await applied.afterDurable?.();
            }
            return {
              schemaVersion: 1,
              controlId: "cancel-1",
              runId: "controlled-run",
              status: "applied",
              appliedSequence: 2,
            };
          },
        };
      },
    });
    await host.handle({
      jsonrpc: "2.0",
      id: "init-v2",
      method: "initialize",
      params: {
        protocolRange: { minVersion: "2.0", maxVersion: "2.0" },
        config: { schemaVersion: 2, name: "demo", agents: { main: {} } },
        configDir: await mkdtemp(path.join(tmpdir(), "coremind-host-config-")),
      },
    });
    await host.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "start",
      method: "run",
      params: { runId: "controlled-run", input: "执行" },
    });

    const response = await host.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "cancel",
      method: "control",
      params: {
        schemaVersion: 1,
        controlId: "cancel-1",
        runId: "controlled-run",
        type: "cancel",
        reason: "用户停止",
      },
    });

    expect({ response, accepted, aborted }).toEqual({
      response: {
        jsonrpc: "2.0",
        id: "cancel",
        result: {
          schemaVersion: 1,
          controlId: "cancel-1",
          runId: "controlled-run",
          status: "applied",
          appliedSequence: 2,
        },
      },
      accepted: [
        {
          schemaVersion: 1,
          controlId: "cancel-1",
          runId: "controlled-run",
          type: "cancel",
          reason: "用户停止",
        },
      ],
      aborted: true,
    });
  });

  it("v2 Delegation Disposition 控制原样进入 Runtime ControlInbox", async () => {
    let accepted: RunControlCommand | undefined;
    const host = new ProtocolHost({
      send: () => {},
      runtimeFactory: async () => ({
        run: () => new Promise<never>(() => {}),
        acceptControl: async (command) => {
          accepted = command;
          return {
            schemaVersion: 1,
            controlId: command.controlId,
            runId: command.runId,
            status: "applied",
            appliedSequence: 4,
          };
        },
      }),
    });
    await host.handle({
      jsonrpc: "2.0",
      id: "init-v2",
      method: "initialize",
      params: {
        protocolRange: { minVersion: "2.0", maxVersion: "2.0" },
        config: { schemaVersion: 2, name: "demo", agents: { main: {} } },
        configDir: await mkdtemp(path.join(tmpdir(), "coremind-host-config-")),
      },
    });
    await host.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "start-disposition",
      method: "run",
      params: { runId: "disposition-run", input: "等待处置" },
    });

    const response = await host.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "apply-disposition",
      method: "control",
      params: {
        schemaVersion: 1,
        controlId: "disposition-control-1",
        runId: "disposition-run",
        type: "delegation_disposition",
        delegationId: "delegation-failed-1",
        action: "choose_alternative",
        reason: "人工选择替代方案",
      },
    });

    expect({ response, accepted }).toEqual({
      response: {
        jsonrpc: "2.0",
        id: "apply-disposition",
        result: {
          schemaVersion: 1,
          controlId: "disposition-control-1",
          runId: "disposition-run",
          status: "applied",
          appliedSequence: 4,
        },
      },
      accepted: {
        schemaVersion: 1,
        controlId: "disposition-control-1",
        runId: "disposition-run",
        type: "delegation_disposition",
        delegationId: "delegation-failed-1",
        action: "choose_alternative",
        reason: "人工选择替代方案",
      },
    });
  });

  it("暂停 Run 在没有活动 Runtime 时持久接收 Delegation Disposition", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-paused-disposition-control-"));
    const runId = "paused-disposition-run";
    try {
      const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
      const journal = new RunStateJournal(runId, store);
      await journal.start({ configName: "paused-disposition" });
      journal.pause({
        outcome: {
          status: "paused",
          finishReason: "delegation_disposition_required",
          error: {
            code: "delegation_disposition_required",
            message: "失败 Child Run 尚未处置",
          },
        },
      });
      await journal.flush();

      const host = new ProtocolHost({ send: () => {} });
      await initializeV2(host, dir);
      const command = {
        schemaVersion: 1 as const,
        controlId: "paused-disposition-control-1",
        runId,
        type: "delegation_disposition" as const,
        delegationId: "delegation-failed-1",
        action: "choose_alternative" as const,
        reason: "人工确认改走替代方案",
      };

      const accepted = await host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "accept-paused-disposition",
        method: "control",
        params: command,
      });
      const duplicate = await host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "duplicate-paused-disposition",
        method: "control",
        params: command,
      });
      const records = await store.read(runId);

      expect(accepted).toMatchObject({
        result: {
          controlId: command.controlId,
          runId,
          status: "accepted",
          acceptedSequence: 3,
        },
      });
      expect(duplicate).toMatchObject({
        result: {
          controlId: command.controlId,
          runId,
          status: "duplicate",
          duplicateOf: "accepted",
          acceptedSequence: 3,
        },
      });
      expect(
        records.filter(
          (record) =>
            record.kind === "control" &&
            (record.payload as { controlId?: string }).controlId === command.controlId,
        ),
      ).toEqual([
        expect.objectContaining({ payload: expect.objectContaining({ state: "accepted" }) }),
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("离线处置写入后不缓存过期 Run 状态", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-paused-disposition-stale-cache-"));
    const runId = "paused-disposition-stale-cache";
    try {
      const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
      const journal = new RunStateJournal(runId, store);
      await journal.start({ configName: "paused-disposition-stale-cache" });
      journal.pause({
        outcome: {
          status: "paused",
          finishReason: "delegation_disposition_required",
          error: {
            code: "delegation_disposition_required",
            message: "失败 Child Run 尚未处置",
          },
        },
      });
      await journal.flush();

      const host = new ProtocolHost({ send: () => {} });
      await initializeV2(host, dir);
      await host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "accept-before-terminal",
        method: "control",
        params: {
          schemaVersion: 1,
          controlId: "control-before-terminal",
          runId,
          type: "delegation_disposition",
          delegationId: "delegation-failed-1",
          action: "choose_alternative",
          reason: "先持久接收处置",
        },
      });
      const acceptedRecords = await store.read(runId);
      const terminalJournal = new RunStateJournal(
        runId,
        store,
        acceptedRecords.at(-1)?.sequence ?? 0,
      );
      terminalJournal.finish({ outcome: { status: "succeeded", finishReason: "completed" } });
      await terminalJournal.flush();

      await expect(
        host.handle({
          jsonrpc: "2.0",
          protocolVersion: "2.0",
          id: "reject-after-terminal",
          method: "control",
          params: {
            schemaVersion: 1,
            controlId: "control-after-terminal",
            runId,
            type: "delegation_disposition",
            delegationId: "delegation-failed-2",
            action: "choose_alternative",
            reason: "终态后不应继续接收",
          },
        }),
      ).resolves.toMatchObject({
        error: { data: { coremindCode: "control_unavailable" } },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("其他 Run 活动时暂停 Run 仍可持久接收离线 Delegation Disposition", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-paused-disposition-while-active-"));
    const pausedRunId = "paused-disposition-while-active";
    try {
      const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
      const journal = new RunStateJournal(pausedRunId, store);
      await journal.start({ configName: "paused-disposition-while-active" });
      journal.pause({
        outcome: {
          status: "paused",
          finishReason: "delegation_disposition_required",
          error: {
            code: "delegation_disposition_required",
            message: "失败 Child Run 尚未处置",
          },
        },
      });
      await journal.flush();

      const host = new ProtocolHost({
        send: () => {},
        runtimeFactory: async () => ({ run: () => new Promise<never>(() => {}) }),
      });
      await initializeV2(host, dir);
      await host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "start-other-run",
        method: "run",
        params: { runId: "active-other-run", input: "保持活动" },
      });

      const response = await host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "accept-paused-disposition-while-active",
        method: "control",
        params: {
          schemaVersion: 1,
          controlId: "paused-disposition-control-while-active",
          runId: pausedRunId,
          type: "delegation_disposition",
          delegationId: "delegation-failed-while-active",
          action: "choose_alternative",
          reason: "人工确认改走替代方案",
        },
      });

      expect(response).toMatchObject({
        result: {
          controlId: "paused-disposition-control-while-active",
          runId: pausedRunId,
          status: "accepted",
        },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("同一 Run 的离线处置写入完成后才允许 Resume 接管", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-control-resume-serialization-"));
    const runId = "serialized-control-resume-run";
    let releaseOfflineRead!: () => void;
    let markOfflineReadCaptured!: () => void;
    const offlineReadReleased = new Promise<void>((resolve) => {
      releaseOfflineRead = resolve;
    });
    const offlineReadCaptured = new Promise<void>((resolve) => {
      markOfflineReadCaptured = resolve;
    });
    let markRuntimeRecordsObserved!: () => void;
    const runtimeRecordsObserved = new Promise<void>((resolve) => {
      markRuntimeRecordsObserved = resolve;
    });
    try {
      const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
      const journal = new RunStateJournal(runId, store);
      await journal.start({
        configName: "serialized-control-resume",
        configFingerprint: demoFingerprint(),
        initialPrompt: "继续执行",
      });
      journal.pause({
        outcome: {
          status: "paused",
          finishReason: "delegation_disposition_required",
          error: {
            code: "delegation_disposition_required",
            message: "失败 Child Run 尚未处置",
          },
        },
      });
      await journal.flush();

      const read = store.read.bind(store);
      let delayNextRead = true;
      store.read = async (requestedRunId) => {
        const records = await read(requestedRunId);
        if (delayNextRead) {
          delayNextRead = false;
          markOfflineReadCaptured();
          await offlineReadReleased;
        }
        return records;
      };
      let runtimeCreations = 0;
      let recordsAtResume: Awaited<ReturnType<FileRunStore["read"]>> = [];
      const host = new ProtocolHost({
        send: () => {},
        runStoreFactory: () => store,
        runtimeFactory: async (options) => {
          runtimeCreations += 1;
          recordsAtResume = await options.runStore!.read(runId);
          markRuntimeRecordsObserved();
          return { run: () => new Promise<never>(() => {}) };
        },
      });
      await initializeV2(host, dir);
      const controlPromise = host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "serialize-offline-control",
        method: "control",
        params: {
          schemaVersion: 1,
          controlId: "serialize-offline-control-1",
          runId,
          type: "delegation_disposition",
          delegationId: "delegation-failed-1",
          action: "choose_alternative",
          reason: "人工确认替代方案",
        },
      });
      await offlineReadCaptured;
      const resumePromise = host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "serialize-resume",
        method: "resume",
        params: { runId, input: "继续执行" },
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      const creationsBeforeControlCommit = runtimeCreations;

      releaseOfflineRead();
      const [control, resume] = await Promise.all([controlPromise, resumePromise]);
      await withTimeout(runtimeRecordsObserved, 1_000, "等待 Runtime 读取 Resume 记录超时");

      expect(creationsBeforeControlCommit).toBe(0);
      expect(control).toMatchObject({
        result: { runId, controlId: "serialize-offline-control-1", status: "accepted" },
      });
      expect(resume).toMatchObject({ result: { runId, selectedProtocol: "2.0" } });
      expect(runtimeCreations).toBe(1);
      expect(
        recordsAtResume.some(
          (record) =>
            record.kind === "control" &&
            (record.payload as { controlId?: string; state?: string }).controlId ===
              "serialize-offline-control-1" &&
            (record.payload as { state?: string }).state === "accepted",
        ),
      ).toBe(true);
    } finally {
      releaseOfflineRead();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("先到达的审批控制在审批点出现后只重试应用一次", async () => {
    let releaseApprovalPoint = () => {};
    const approvalPoint = new Promise<void>((resolve) => {
      releaseApprovalPoint = resolve;
    });
    let resolveDecision = (_decision: "allow" | "deny") => {};
    const resolvedDecision = new Promise<"allow" | "deny">((resolve) => {
      resolveDecision = resolve;
    });
    let pendingControl: RunControlCommand | undefined;
    let pendingRetries = 0;
    const host = new ProtocolHost({
      send: () => {},
      runtimeFactory: async (options) => ({
        run: async () => {
          await approvalPoint;
          const decision = await options.approveTool!({
            approvalId: "approval-early-1",
            runId: "approval-run",
            agent: "main",
            tool: "write",
            args: { path: "result.md" },
            argumentsFingerprint: "d".repeat(64),
            risk: "high",
            reason: "敏感工具需要批准",
            effect: {
              operations: ["write"],
              paths: ["result.md"],
              urls: [],
              reversible: true,
              declared: true,
            },
          });
          resolveDecision(decision);
          return new Promise<never>(() => {});
        },
        acceptControl: async (command) => {
          pendingControl = command;
          expect(await options.applyControl!(command)).toBe("accepted");
          return {
            schemaVersion: 1,
            controlId: command.controlId,
            runId: command.runId,
            status: "accepted",
            acceptedSequence: 1,
          };
        },
        applyPendingControls: async () => {
          pendingRetries += 1;
          if (!pendingControl) return [];
          const result = await options.applyControl!(pendingControl);
          if (typeof result === "object" && result.status === "applied") {
            await result.afterDurable?.();
          }
          return [];
        },
      }),
    });
    await host.handle({
      jsonrpc: "2.0",
      id: "init-v2",
      method: "initialize",
      params: {
        protocolRange: { minVersion: "2.0", maxVersion: "2.0" },
        config: { schemaVersion: 2, name: "demo", agents: { main: {} } },
        configDir: await mkdtemp(path.join(tmpdir(), "coremind-host-config-")),
      },
    });
    await host.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "start",
      method: "run",
      params: { runId: "approval-run", input: "等待审批" },
    });
    const accepted = await host.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "approve-early",
      method: "control",
      params: {
        schemaVersion: 1,
        controlId: "approval-control-1",
        runId: "approval-run",
        type: "approval",
        approvalId: "approval-early-1",
        decision: "allow",
      },
    });

    releaseApprovalPoint();

    expect({
      accepted,
      decision: await withTimeout(resolvedDecision, 250),
      pendingRetries,
    }).toEqual({
      accepted: {
        jsonrpc: "2.0",
        id: "approve-early",
        result: {
          schemaVersion: 1,
          controlId: "approval-control-1",
          runId: "approval-run",
          status: "accepted",
          acceptedSequence: 1,
        },
      },
      decision: "allow",
      pendingRetries: 1,
    });
  });

  it("按 durable sequence 分页续读事件，并从同一前缀查询 Projection", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-protocol-v2-events-"));
    const runId = "events-run";
    try {
      const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
      const journal = new RunStateJournal(runId, store);
      await journal.appendFact("start", { configName: "events" }, { eventId: "fact-start" });
      await journal.appendFact(
        "event",
        {
          eventId: "trace-agent-start",
          runId,
          sequence: 1,
          timestamp: "2026-08-25T00:00:01.000Z",
          event: { type: "agent_start", agent: "main", turnId: "turn-1" },
        },
        { eventId: "fact-agent-start" },
      );
      await new ControlInbox({
        runId: runId as RunId,
        journal,
        records: await store.read(runId),
        apply: async () => "accepted",
      }).accept({ schemaVersion: 1, controlId: "cancel-pending", runId, type: "cancel" });

      const host = new ProtocolHost({ send: () => {} });
      await host.handle({
        jsonrpc: "2.0",
        id: "init-v2",
        method: "initialize",
        params: {
          protocolRange: { minVersion: "2.0", maxVersion: "2.0" },
          config: { schemaVersion: 2, name: "demo", agents: { main: {} } },
          configDir: dir,
        },
      });
      const firstPageRequest = {
        jsonrpc: "2.0" as const,
        protocolVersion: "2.0" as const,
        id: "events-page-1",
        method: "events" as const,
        params: { runId, afterSequence: 0, limit: 2 },
      };
      const firstPage = await host.handle(firstPageRequest);
      const replayedFirstPage = await host.handle({ ...firstPageRequest, id: "events-replay" });
      const secondPage = await host.handle({
        ...firstPageRequest,
        id: "events-page-2",
        params: { runId, afterSequence: 2, limit: 2 },
      });
      const query = await host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "query",
        method: "query",
        params: { runId },
      });

      expect(firstPage).toMatchObject({
        result: {
          schemaVersion: 1,
          runId,
          afterSequence: 0,
          nextCursor: 2,
          hasMore: true,
          events: [
            {
              protocolVersion: "2.0",
              eventType: "fact.start",
              eventSchemaVersion: 1,
              runId,
              sequence: 1,
              eventId: "fact-start",
              payload: { configName: "events" },
              ignorable: false,
              sensitivity: "local",
            },
            {
              eventType: "agent_start",
              runId,
              sequence: 2,
              eventId: "fact-agent-start",
              turnId: "turn-1",
              payload: { type: "agent_start", agent: "main", turnId: "turn-1" },
            },
          ],
        },
      });
      expect((replayedFirstPage as { result?: { events?: unknown } }).result?.events).toEqual(
        (firstPage as { result?: { events?: unknown } }).result?.events,
      );
      expect(secondPage).toMatchObject({
        result: { afterSequence: 2, nextCursor: 3, hasMore: false, events: [{ sequence: 3 }] },
      });
      expect(query).toMatchObject({
        result: {
          schemaVersion: 1,
          runId,
          derivedFromSequence: 3,
          projection: {
            runId,
            status: "interrupted",
            pendingControls: [
              {
                source: "control_inbox",
                controlId: "cancel-pending",
                runId,
                type: "cancel",
                acceptedSequence: 3,
              },
            ],
          },
        },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("Protocol v2 events 与 query 从同一 delegation Facts 返回等价 Child Run tree", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-protocol-v2-child-runs-"));
    const runId = "child-tree-parent";
    try {
      const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
      const journal = new RunStateJournal(runId, store);
      await journal.start({ configName: "child-tree" });
      const identity = {
        parentRunId: runId,
        childRunId: "child-tree-child",
        delegationId: "delegation-tree",
        inputFingerprint: "sha256:tree",
        recordedAt: "2026-08-27T00:00:00.000Z",
      };
      const result = {
        outcome: { status: "succeeded", finishReason: "done" },
        evidence: ["event:child-done"],
        artifacts: [],
        workspaceChanges: [],
        unresolvedRisks: [],
      };
      const model = {
        providerId: "test",
        model: "test-model",
        providerConfigFingerprint: "sha256:test-provider-config",
        agentPromptFingerprint: "sha256:test-agent-prompt",
        agentDelegationFingerprint: "sha256:test-agent-delegation",
      };
      await journal.appendFact(
        "delegation",
        {
          type: "delegation_recorded",
          ...identity,
          parentTurnId: "turn-parent",
          parentStepId: "step-parent",
          agentName: "worker",
          model,
          workspace: { canonicalRoot: dir, lease: "shared_canonical" },
          lifecyclePolicy: {
            join: "structured",
            cancel: "propagate_parent",
            orphan: "audit_pause",
            detach: "forbidden",
          },
          context: { workingSetFingerprint: "sha256:context", references: [] },
          inheritedPolicy: {
            depth: 1,
            model,
            workspace: { canonicalRoot: dir, lease: "shared_canonical" },
            protectedContextReferences: [],
            budget: {
              tokens: 100,
              toolCalls: 1,
              costUsd: 1,
              wallTimeMs: 1_000,
              steps: 1,
              descendants: 0,
            },
            permissions: {
              mode: "ask",
              workspaceOnly: true,
              network: "deny",
              tools: ["read"],
              paths: ["."],
              credentials: [],
            },
            environment: { networkEgress: "denied" },
            maxDepth: 3,
            maxActiveChildren: 4,
          },
          requestedAllocation: {
            tokens: 100,
            toolCalls: 1,
            costUsd: 1,
            wallTimeMs: 1_000,
            steps: 1,
            descendants: 0,
          },
          requestedPermissions: {
            mode: "ask",
            workspaceOnly: true,
            network: "deny",
            tools: ["read"],
            paths: ["."],
            credentials: [],
          },
          requestedEnvironment: { networkEgress: "denied" },
        },
        { durability: "critical", eventId: "delegation-recorded" },
      );
      await journal.appendFact(
        "delegation",
        { type: "child_created", ...identity },
        { durability: "critical", eventId: "child-created" },
      );
      await journal.appendFact(
        "delegation",
        { type: "child_running", ...identity },
        { eventId: "child-running" },
      );
      await journal.appendFact(
        "delegation",
        { type: "child_terminal", ...identity, result },
        { durability: "critical", eventId: "child-terminal" },
      );
      await journal.appendFact(
        "delegation",
        { type: "parent_joined", ...identity, result },
        { durability: "critical", eventId: "parent-joined" },
      );

      const host = new ProtocolHost({ send: () => {} });
      await initializeV2(host, dir);
      const events = await host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "child-events",
        method: "events",
        params: { runId, afterSequence: 1 },
      });
      const query = await host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "child-query",
        method: "query",
        params: { runId },
      });

      expect((events as { result?: { events?: unknown[] } }).result?.events).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            eventType: "fact.delegation",
            parentRunId: runId,
            childRunId: "child-tree-child",
            delegationId: "delegation-tree",
          }),
        ]),
      );
      expect(query).toMatchObject({
        result: {
          projection: {
            childRuns: {
              nodes: [
                expect.objectContaining({
                  parentRunId: runId,
                  childRunId: "child-tree-child",
                  delegationId: "delegation-tree",
                  agentName: "worker",
                  status: "joined",
                }),
              ],
              quiescent: true,
            },
          },
        },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("cursor 早于保留窗口时返回 Projection snapshot 与受控新游标", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-protocol-v2-expired-cursor-"));
    const runId = "expired-cursor-run";
    const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
    const journal = new RunStateJournal(runId, store);
    await journal.appendFact("start", { configName: "expired" }, { eventId: "start-event" });
    await journal.appendFact("event", {
      eventId: "trace-1",
      runId,
      sequence: 1,
      timestamp: "2026-08-25T00:00:01.000Z",
      event: { type: "agent_start", agent: "main" },
    });
    await journal.appendFact("pause", { reason: "process_interrupted" });
    const windowedStore = Object.assign(store, {
      readEventWindow: async () => ({
        retainedFromSequence: 3,
        latestSequence: 3,
        records: (await store.read(runId)).filter((record) => record.sequence >= 3),
      }),
    });
    const host = new ProtocolHost({
      send: () => {},
      runStoreFactory: () => windowedStore,
    });

    try {
      await initializeV2(host, dir);
      const response = await host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "expired-events",
        method: "events",
        params: { runId, afterSequence: 0 },
      });

      expect(response).toMatchObject({
        error: {
          data: {
            coremindCode: "cursor_expired",
            details: {
              recovery: {
                runId,
                newCursor: 2,
                derivedFromSequence: 3,
                projection: { runId, status: "paused" },
              },
            },
          },
        },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("自定义窗口读取期间合法追加时，逐页返回连续的权威事实", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-events-window-append-"));
    const runId = "window-append";
    const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
    const journal = new RunStateJournal(runId, store);
    const windowedStore = Object.assign(store, {
      readEventWindow: async ({
        afterSequence,
        limit,
      }: {
        afterSequence: number;
        limit: number;
      }) => {
        if (afterSequence === 0)
          await journal.appendFact("pause", { reason: "process_interrupted" });
        const current = await store.read(runId);
        return {
          retainedFromSequence: 1,
          latestSequence: current.at(-1)!.sequence,
          records: current.slice(afterSequence, afterSequence + limit),
        };
      },
    });
    const host = new ProtocolHost({ send: () => {}, runStoreFactory: () => windowedStore });
    const events = (afterSequence: number) =>
      host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: afterSequence,
        method: "events",
        params: { runId, afterSequence, limit: 1 },
      });
    try {
      await initializeV2(host, dir);
      await journal.appendFact("start", { configName: "demo" }, { eventId: "start-fixture" });
      await expect(events(0)).resolves.toMatchObject({
        result: { nextCursor: 1, hasMore: true, events: [{ sequence: 1 }] },
      });
      await expect(events(1)).resolves.toMatchObject({
        result: { nextCursor: 2, hasMore: false, events: [{ sequence: 2 }] },
      });
      await expect(events(2)).resolves.toMatchObject({
        result: { nextCursor: 2, hasMore: false, events: [] },
      });
    } finally {
      await host.shutdown();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("分页与空页都拒绝页外的损坏事实，不能只校验返回事件", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-events-prefix-validation-"));
    const runId = "invalid-prefix-run";
    try {
      const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
      await mkdir(path.dirname(store.pathFor(runId)), { recursive: true });
      const host = new ProtocolHost({ send: () => {} });
      await initializeV2(host, dir);
      const badFacts = [
        {
          kind: "event",
          payload: {
            eventId: "bad-event",
            runId,
            sequence: 1,
            timestamp: "2026-09-23T00:00:00.000Z",
            event: { type: "agent_start" },
          },
        },
        { kind: "finish", payload: { outcome: { status: "invalid" } } },
        { kind: "checkpoint", payload: { checkpointId: "incomplete" } },
        { kind: "control", payload: {} },
        { kind: "delegation", payload: {} },
        { kind: "telemetry_consent", payload: {} },
      ];
      for (const badFact of badFacts) {
        const records = [
          { kind: "start", payload: { configName: "prefix-validation" } },
          badFact,
          {
            kind: "event",
            payload: {
              eventId: "good-event",
              runId,
              sequence: 2,
              timestamp: "2026-09-23T00:00:01.000Z",
              event: { type: "agent_start", agent: "main" },
            },
          },
        ].map((fact, index) => ({
          version: 1,
          runId,
          sequence: index + 1,
          timestamp: "2026-09-23T00:00:00.000Z",
          ...fact,
        }));
        await writeFile(
          store.pathFor(runId),
          `${records.map((record) => JSON.stringify(record)).join("\n")}\n`,
          "utf8",
        );
        for (const afterSequence of [0, 2, 3]) {
          const response = await host.handle({
            jsonrpc: "2.0",
            protocolVersion: "2.0",
            id: "page",
            method: "events",
            params: { runId, afterSequence, limit: 1 },
          });
          expect(response, `${badFact.kind}, cursor=${afterSequence}`).toMatchObject({
            error: { data: { coremindCode: "run_state_corrupt" } },
          });
        }
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("持久前缀中的未知事件类型失败关闭", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-protocol-v2-unknown-event-"));
    const runId = "unknown-event-run";
    try {
      const journal = new RunStateJournal(
        runId,
        new FileRunStore(path.join(dir, ".coremind", "runs")),
      );
      await journal.appendFact("start", { configName: "unknown-event" });
      await journal.appendFact("event", {
        eventId: "unknown-event-1",
        runId,
        sequence: 1,
        timestamp: "2026-08-25T00:00:01.000Z",
        event: { type: "future_non_ignorable_event", payload: "不能猜测" },
      });
      const host = new ProtocolHost({ send: () => {} });
      await host.handle({
        jsonrpc: "2.0",
        id: "init-v2",
        method: "initialize",
        params: {
          protocolRange: { minVersion: "2.0", maxVersion: "2.0" },
          config: { schemaVersion: 2, name: "demo", agents: { main: {} } },
          configDir: dir,
        },
      });

      expect(
        await host.handle({
          jsonrpc: "2.0",
          protocolVersion: "2.0",
          id: "events-unknown",
          method: "events",
          params: { runId, afterSequence: 0 },
        }),
      ).toMatchObject({
        error: {
          data: { coremindCode: "run_state_corrupt" },
        },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("已知事件缺少类型专属必填字段时失败关闭", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-protocol-v2-invalid-event-"));
    const runId = "invalid-known-event-run";
    try {
      const journal = new RunStateJournal(
        runId,
        new FileRunStore(path.join(dir, ".coremind", "runs")),
      );
      await journal.appendFact("start", { configName: "invalid-known-event" });
      await journal.appendFact("event", {
        eventId: "invalid-agent-start",
        runId,
        sequence: 1,
        timestamp: "2026-08-25T00:00:01.000Z",
        event: { type: "agent_start" },
      });
      const host = new ProtocolHost({ send: () => {} });
      await initializeV2(host, dir);

      expect(
        await host.handle({
          jsonrpc: "2.0",
          protocolVersion: "2.0",
          id: "events-invalid-known",
          method: "events",
          params: { runId, afterSequence: 0 },
        }),
      ).toMatchObject({ error: { data: { coremindCode: "run_state_corrupt" } } });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("v2 chat 与 resume 立即返回 RunHandle，并映射到同一 Runtime", async () => {
    let chatOptions: CoreMindRuntimeOptions | undefined;
    const chatHost = new ProtocolHost({
      send: () => {},
      runtimeFactory: async (options) => {
        chatOptions = options;
        return { run: () => new Promise<never>(() => {}) };
      },
    });
    await initializeV2(chatHost);
    const chat = await chatHost.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "chat",
      method: "chat",
      params: { runId: "chat-run", agent: "main", message: "继续讨论" },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    let resumeOptions: CoreMindRuntimeOptions | undefined;
    const resumeHost = new ProtocolHost({
      send: () => {},
      runtimeFactory: async (options) => {
        resumeOptions = options;
        return { run: () => new Promise<never>(() => {}) };
      },
    });
    const resumeDir = await mkdtemp(path.join(tmpdir(), "coremind-valid-resume-"));
    const resumeJournal = new RunStateJournal(
      "paused-run",
      new FileRunStore(path.join(resumeDir, ".coremind", "runs")),
    );
    await resumeJournal.start({ configFingerprint: demoFingerprint(), initialPrompt: "继续执行" });
    resumeJournal.pause({ reason: "approval" });
    await resumeJournal.flush();
    await initializeV2(resumeHost, resumeDir);
    const resume = await resumeHost.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "resume",
      method: "resume",
      params: { runId: "paused-run", input: "继续执行" },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(chat).toMatchObject({ result: { runId: "chat-run", selectedProtocol: "2.0" } });
    expect(chatOptions).toMatchObject({
      initialPrompt: "继续讨论",
      runId: "chat-run",
      config: { defaultAgent: "main", session: { enabled: true } },
    });
    expect(resume).toMatchObject({ result: { runId: "paused-run", selectedProtocol: "2.0" } });
    expect(resumeOptions).toMatchObject({
      initialPrompt: "继续执行",
      runId: "paused-run",
      resumeRunId: "paused-run",
    });
  });

  it("同一 RunId 跨 start method 返回 run_id_conflict", async () => {
    const host = new ProtocolHost({
      send: () => {},
      runtimeFactory: async () => ({ run: () => new Promise<never>(() => {}) }),
    });
    await initializeV2(host);
    await host.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "run",
      method: "run",
      params: { runId: "method-conflict", input: "执行" },
    });

    expect(
      await host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "chat",
        method: "chat",
        params: { runId: "method-conflict", agent: "main", message: "聊天" },
      }),
    ).toMatchObject({ error: { data: { coremindCode: "run_id_conflict" } } });
  });

  it("合法 RunId 不与 Worker 内部 transition 身份冲突", async () => {
    const host = new ProtocolHost({
      send: () => {},
      runtimeFactory: async () => ({ run: () => new Promise<never>(() => {}) }),
    });
    await initializeV2(host);

    await expect(
      withTimeout(
        host.handle({
          jsonrpc: "2.0",
          protocolVersion: "2.0",
          id: "worker-key-run",
          method: "run",
          params: { runId: "__worker__", input: "执行" },
        }),
        1_000,
      ),
    ).resolves.toMatchObject({ result: { runId: "__worker__" } });
  });

  it("同一 Host 中首个运行持久暂停后允许 resume 承接同一 RunId", async () => {
    const starts: CoreMindRuntimeOptions[] = [];
    const host = new ProtocolHost({
      send: () => {},
      runtimeFactory: async (options) => {
        starts.push(options);
        const runtime = await completedParityRuntimeFactory(!!options.resumeRunId)(options);
        return {
          run: async () => {
            const result = await runtime.run();
            if (!options.resumeRunId) {
              const records = await options.runStore!.read(options.runId!);
              const journal = new RunStateJournal(
                options.runId!,
                options.runStore!,
                records.at(-1)!.sequence,
              );
              journal.pause({ reason: "approval" });
              await journal.flush();
            }
            return result;
          },
        };
      },
    });
    await initializeV2(host);
    await host.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "run-before-resume",
      method: "run",
      params: { runId: "same-host-resume", input: "初次执行" },
    });
    await vi.waitFor(
      async () => {
        expect(
          await host.handle({
            jsonrpc: "2.0",
            protocolVersion: "2.0",
            id: "query-paused",
            method: "query",
            params: { runId: "same-host-resume" },
          }),
        ).toMatchObject({ result: { projection: { status: "paused" } } });
      },
      { timeout: 10_000 },
    );

    const resumed = await host.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "resume-after-run",
      method: "resume",
      params: { runId: "same-host-resume", input: "初次执行" },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(resumed).toMatchObject({
      result: { runId: "same-host-resume", selectedProtocol: "2.0" },
    });
    expect(starts).toHaveLength(2);
    expect(starts[1]).toMatchObject({
      runId: "same-host-resume",
      resumeRunId: "same-host-resume",
      initialPrompt: "初次执行",
      protocolStart: { method: "resume" },
    });
  });

  it("Host 重启后从 start Fact 重建重复 start 的 RunHandle", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-protocol-host-restart-"));
    const runId = "host-restart-run";
    const params = { runId, input: "继续执行" };
    const fingerprint = createHash("sha256")
      .update(JSON.stringify({ method: "run", params }))
      .digest("hex");
    const acceptedAt = "2026-08-25T00:00:00.000Z";
    const store = new FileRunStore(path.join(dir, ".coremind", "runs"));
    const journal = new RunStateJournal(runId, store);
    await journal.start({
      protocolStart: { protocolVersion: "2.0", method: "run", fingerprint, acceptedAt },
    });
    let runtimeCreations = 0;
    const host = new ProtocolHost({
      send: () => {},
      runtimeFactory: async () => {
        runtimeCreations++;
        return { run: () => new Promise<never>(() => {}) };
      },
    });

    try {
      await initializeV2(host, dir);
      const duplicate = await host.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "duplicate-after-restart",
        method: "run",
        params,
      });

      expect(duplicate).toMatchObject({ result: { runId, acceptedAt } });
      expect(runtimeCreations).toBe(0);
      expect(await store.read(runId)).toEqual([
        expect.objectContaining({ kind: "start" }),
        expect.objectContaining({
          kind: "pause",
          payload: expect.objectContaining({ reason: "process_interrupted" }),
        }),
      ]);

      const conflictingHost = new ProtocolHost({
        send: () => {},
        runtimeFactory: async () => {
          runtimeCreations++;
          return { run: () => new Promise<never>(() => {}) };
        },
      });
      await initializeV2(conflictingHost, dir);
      expect(
        await conflictingHost.handle({
          jsonrpc: "2.0",
          protocolVersion: "2.0",
          id: "conflict-after-restart",
          method: "run",
          params: { runId, input: "不同输入" },
        }),
      ).toMatchObject({ error: { data: { coremindCode: "run_id_conflict" } } });
      expect(runtimeCreations).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("独立 Host 进程崩溃后重启不重复 Provider 或 Tool 副作用", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-protocol-host-crash-"));
    const effectMarker = path.join(dir, "effects.log");
    const runId = "host-process-crash-run";
    const input = "执行一次副作用后等待";
    const probe = fileURLToPath(
      new URL("../../../scripts/protocol-host-crash-probe.mjs", import.meta.url),
    );
    const child = spawn(process.execPath, [probe, dir, effectMarker, runId, input], {
      stdio: "pipe",
      windowsHide: true,
    });

    try {
      await waitForProbeReady(child);
      expect(child.exitCode).toBeNull();
      await forceTerminateChild(child);

      let runtimeCreations = 0;
      const restarted = new ProtocolHost({
        send: () => {},
        runtimeFactory: async () => {
          runtimeCreations++;
          return { run: () => new Promise<never>(() => {}) };
        },
      });
      await initializeV2(restarted, dir);
      const duplicate = await restarted.handle({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        id: "duplicate-after-process-crash",
        method: "run",
        params: { runId, input },
      });
      const records = await new FileRunStore(path.join(dir, ".coremind", "runs")).read(runId);
      const effects = (await readFile(effectMarker, "utf8")).trim().split("\n");

      expect(duplicate).toMatchObject({ result: { runId, selectedProtocol: "2.0" } });
      expect(runtimeCreations).toBe(0);
      expect(effects).toEqual(["provider", "tool"]);
      expect(records).toEqual([
        expect.objectContaining({ kind: "admission" }),
        expect.objectContaining({ kind: "start" }),
        expect.objectContaining({
          kind: "pause",
          payload: expect.objectContaining({ reason: "process_interrupted" }),
        }),
      ]);
    } finally {
      try {
        await forceTerminateChild(child);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }, 30_000);

  it("正式 Child Run 在 Host 崩溃后先 orphan audit，再从同一事实前缀重建 tree", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "coremind-protocol-child-crash-"));
    const configPath = path.join(dir, "probe-config.json");
    const effectMarker = path.join(dir, "effect-marker.log");
    const runId = "protocol-child-crash-parent";
    const probe = fileURLToPath(
      new URL("../../../scripts/protocol-child-run-crash-probe.mjs", import.meta.url),
    );
    const child = spawn(process.execPath, [probe, dir, configPath, runId], {
      stdio: "pipe",
      windowsHide: true,
    });
    let observer: ReturnType<typeof createServer> | undefined;

    try {
      await waitForProbeReady(child);
      await forceTerminateChild(child);
      const config = JSON.parse(await readFile(configPath, "utf8")) as {
        provider: { baseUrl: string };
      };
      const providerPort = Number(new URL(config.provider.baseUrl).port);
      let providerRequests = 0;
      observer = createServer((_request, response) => {
        providerRequests += 1;
        response.statusCode = 500;
        response.end("Resume 不得重新请求 Provider");
      });
      await withTimeout(
        new Promise<void>((resolve, reject) => {
          const onError = (error: Error) => reject(error);
          observer!.once("error", onError);
          observer!.listen(providerPort, "127.0.0.1", () => {
            observer!.off("error", onError);
            resolve();
          });
        }),
        5_000,
        "等待 Provider observer 监听端口超时",
      );

      const restarted = new ProtocolHost({ send: () => {} });
      await withTimeout(
        initializeV2With(restarted, { config, configDir: dir, cwd: dir }),
        5_000,
        "等待重启 Host 初始化超时",
      );
      expect(
        await withTimeout(
          restarted.handle({
            jsonrpc: "2.0",
            protocolVersion: "2.0",
            id: "resume-child-after-host-crash",
            method: "resume",
            params: { runId, input: "启动 Child 并等待" },
          }),
          5_000,
          "等待崩溃后 Resume 返回超时",
        ),
      ).toMatchObject({ result: { runId, selectedProtocol: "2.0" } });

      let query: Awaited<ReturnType<ProtocolHost["handle"]>> | undefined;
      for (let attempt = 0; attempt < 100; attempt++) {
        query = await withTimeout(
          restarted.handle({
            jsonrpc: "2.0",
            protocolVersion: "2.0",
            id: `query-child-after-crash-${attempt}`,
            method: "query",
            params: { runId },
          }),
          5_000,
          `等待崩溃恢复 Projection query 超时：attempt=${attempt}`,
        );
        const childRuns = (
          query as {
            result?: {
              projection?: {
                childRuns?: {
                  nodes?: Array<{
                    status?: string;
                    outcome?: { finishReason?: string };
                    disposition?: { state?: string; requiredActor?: string };
                  }>;
                };
              };
            };
          }
        ).result?.projection?.childRuns;
        if (
          childRuns?.nodes?.some(
            (node) =>
              node.status === "joined" &&
              node.outcome?.finishReason === "child_run_orphaned" &&
              node.disposition?.state === "required" &&
              node.disposition.requiredActor === "human",
          )
        ) {
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }

      const records = await new FileRunStore(path.join(dir, ".coremind", "runs")).read(runId);
      const lifecycle = records.flatMap((record) =>
        record.kind === "delegation" ? [(record.payload as { type: string }).type] : [],
      );
      const orphaned = lifecycle.indexOf("child_orphaned");
      const joined = lifecycle.indexOf("parent_joined");

      expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
      expect(providerRequests).toBe(0);
      expect((await readFile(effectMarker, "utf8")).trim().split("\n")).toEqual(["child-effect"]);
      expect(orphaned).toBeGreaterThanOrEqual(0);
      expect(joined).toBeGreaterThan(orphaned);
      expect(query).toMatchObject({
        result: {
          projection: {
            childRuns: {
              nodes: [
                expect.objectContaining({
                  parentRunId: runId,
                  delegationId: expect.any(String),
                  childRunId: expect.any(String),
                  status: "joined",
                  outcome: expect.objectContaining({
                    status: "paused",
                    finishReason: "child_run_orphaned",
                  }),
                  disposition: expect.objectContaining({
                    state: "required",
                    requiredActor: "human",
                  }),
                }),
              ],
              activeDescendants: 0,
              unhandledDescendants: 1,
              quiescent: false,
            },
          },
        },
      });
      await withTimeout(restarted.shutdown(), 7_000, "等待重启 Host shutdown 超时");
    } finally {
      try {
        await forceTerminateChild(child);
      } finally {
        if (observer) {
          await withTimeout(
            new Promise<void>((resolve) => observer!.close(() => resolve())),
            2_000,
            "等待 Provider observer 关闭超时",
          );
        }
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }, 40_000);

  it("客户端断线导致 send 抛错时不取消或中断后台 Run", async () => {
    let continuedAfterTrace = false;
    let aborted = false;
    const host = new ProtocolHost({
      send: () => {
        throw new Error("client disconnected");
      },
      runtimeFactory: async (options) => {
        options.signal?.addEventListener("abort", () => {
          aborted = true;
        });
        return {
          run: async () => {
            options.trace?.({
              runId: "disconnect-run",
              sequence: 1,
              eventId: "disconnect-event",
              timestamp: "2026-08-25T00:00:00.000Z",
              event: { type: "agent_start", agent: "main" },
            });
            continuedAfterTrace = true;
            return new Promise<never>(() => {});
          },
        };
      },
    });
    await initializeV2(host);

    await host.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: "disconnect-start",
      method: "run",
      params: { runId: "disconnect-run", input: "继续执行" },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect({ continuedAfterTrace, aborted }).toEqual({
      continuedAfterTrace: true,
      aborted: false,
    });
  });

  it("父 Runtime 已返回但 Child tree 未静止时 shutdown 不谎报 quiescent", async () => {
    const baseFactory = completedParityRuntimeFactory();
    const host = new ProtocolHost({
      send: () => {},
      runtimeFactory: async (options) => {
        const base = await baseFactory({
          ...options,
          runId: options.runId ?? `non-quiescent-run-${Date.now()}`,
        });
        return {
          run: async () => ({
            ...(await base.run()),
            childRuns: {
              nodes: [],
              activeDescendants: 1,
              unhandledDescendants: 1,
              quiescent: false,
            },
          }),
        } as never;
      },
    });
    await host.handle({
      jsonrpc: "2.0",
      id: "init-non-quiescent",
      method: "initialize",
      params: {
        protocolVersion: "1.0",
        config: { schemaVersion: 2, name: "demo", agents: { main: {} } },
        configDir: await mkdtemp(path.join(tmpdir(), "coremind-host-config-")),
      },
    });
    const response = await host.handle({
      jsonrpc: "2.0",
      id: "non-quiescent-run",
      method: "run",
      params: { input: "执行" },
    });

    expect(response).toMatchObject({ result: { childRuns: { quiescent: false } } });
    await expect(host.shutdown()).resolves.toEqual({ closed: true, quiescent: false });
  });

  it("父 Runtime 执行已静止但 Child 等待处置时 shutdown 按执行资源返回 quiescent", async () => {
    const baseFactory = completedParityRuntimeFactory();
    const host = new ProtocolHost({
      send: () => {},
      runtimeFactory: async (options) => {
        const base = await baseFactory({
          ...options,
          runId: options.runId ?? `disposition-pending-run-${Date.now()}`,
        });
        return {
          run: async () => ({
            ...(await base.run()),
            childRuns: {
              nodes: [{ status: "joined" }],
              activeDescendants: 0,
              unhandledDescendants: 1,
              quiescent: false,
            },
          }),
        } as never;
      },
    });
    await host.handle({
      jsonrpc: "2.0",
      id: "init-disposition-pending",
      method: "initialize",
      params: {
        protocolVersion: "1.0",
        config: { schemaVersion: 2, name: "demo", agents: { main: {} } },
        configDir: await mkdtemp(path.join(tmpdir(), "coremind-host-config-")),
      },
    });
    const response = await host.handle({
      jsonrpc: "2.0",
      id: "disposition-pending-run",
      method: "run",
      params: { input: "执行" },
    });

    expect(response).toMatchObject({ result: { childRuns: { quiescent: false } } });
    await expect(host.shutdown()).resolves.toEqual({ closed: true, quiescent: true });
  });
});

function completedParityRuntimeFactory(finish = true) {
  return async (options: CoreMindRuntimeOptions) => ({
    run: async () => {
      const runId = options.runId!;
      const timestamp = "2026-08-25T00:00:00.000Z";
      const entry = {
        eventId: "parity-agent-start",
        runId,
        sequence: 1,
        timestamp,
        event: { type: "agent_start" as const, agent: "main" },
      };
      const journal = new RunStateJournal(
        runId,
        options.runStore!,
        (await options.runStore!.read(runId)).at(-1)?.sequence ?? 0,
      );
      await journal.start({
        configName: "parity",
        configFingerprint: fingerprintRunConfig(options.config),
        initialPrompt: options.initialPrompt,
        ...(options.protocolStart ? { protocolStart: options.protocolStart } : {}),
      });
      journal.event(entry);
      if (finish) journal.finish({ outcome: { status: "succeeded", finishReason: "completed" } });
      await journal.flush();
      const operation = {
        schemaVersion: 1 as const,
        operationId: `operation-${runId}`,
        runId,
        correlationId: `${runId}:operation-${runId}`,
        state: "completed" as const,
        transitionSequence: 3,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      const outcome = { status: "succeeded" as const, finishReason: "completed" };
      const metrics = {
        durationMs: 0,
        turns: 1,
        steps: { total: 0, succeeded: 0, failed: 0 },
        toolCalls: 0,
        toolFailures: 0,
        retries: 0,
        outputChars: 2,
      };
      const evaluation = {
        profile: "standard" as const,
        scenarioResults: [],
        qualityScores: {},
        securityFindings: [],
      };
      const releaseReadiness = { ready: false, blockers: ["fixture"], warnings: [] };
      return {
        runId,
        operation,
        outcome,
        metrics,
        evaluation,
        releaseReadiness,
        trace: [entry],
        outputs: new Map(),
        messages: new Map(),
        transcript: "完成",
        checkpoints: [],
        observability: parityObservability(),
        snapshot: {
          schemaVersion: 1 as const,
          runId,
          operation,
          outcome,
          metrics,
          evaluation,
          releaseReadiness,
          trace: [entry],
          checkpoints: [],
          artifacts: [],
          extensions: [],
          resumable: false,
        },
      };
    },
  });
}

function protocolV2IdempotencySizes(host: ProtocolHost): {
  starts: number;
  calls: number;
  results: number;
} {
  const state = host as unknown as {
    protocolV2Starts: Map<unknown, unknown>;
    closedProtocolV2ToolCalls: Map<unknown, unknown>;
    settledProtocolV2ToolResults: Map<unknown, unknown>;
  };
  return {
    starts: state.protocolV2Starts.size,
    calls: state.closedProtocolV2ToolCalls.size,
    results: state.settledProtocolV2ToolResults.size,
  };
}

function canonicalSha256(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
    .join(",")}}`;
}

async function waitForProbeReady(child: ChildProcessWithoutNullStreams): Promise<void> {
  let stdout = "";
  let stderr = "";
  child.stderr.setEncoding("utf8");
  child.stdout.setEncoding("utf8");
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      child.stdout.off("data", onStdout);
      child.stderr.off("data", onStderr);
      child.off("exit", onExit);
      child.off("error", onError);
    };
    const succeed = () => {
      cleanup();
      resolve();
    };
    const fail = (error: Error) => {
      cleanup();
      reject(error);
    };
    const onStdout = (chunk: string) => {
      stdout += chunk;
      if (stdout.includes("READY\n")) succeed();
    };
    const onStderr = (chunk: string) => {
      stderr += chunk;
    };
    const onExit = (code: number | null, signal: NodeJS.Signals | null) => {
      fail(
        new Error(
          `Host 崩溃探针在 READY 前退出：code=${String(code)} signal=${String(signal)} ${stderr}`,
        ),
      );
    };
    const onError = (error: Error) => fail(error);
    const timer = setTimeout(
      () => fail(new Error(`等待 Host 崩溃探针 READY 超时：${stderr}`)),
      20_000,
    );
    child.stdout.on("data", onStdout);
    child.stderr.on("data", onStderr);
    child.once("exit", onExit);
    child.once("error", onError);
  });
}

async function forceTerminateChild(child: ChildProcessWithoutNullStreams): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = waitForChildExit(child);
  const signaled = child.kill("SIGKILL");
  if (!signaled && child.exitCode === null && child.signalCode === null) {
    throw new Error("无法终止 Host 崩溃探针进程");
  }
  await exited;
}

async function waitForChildExit(child: ChildProcessWithoutNullStreams): Promise<void> {
  await withTimeout(
    new Promise<void>((resolve, reject) => {
      child.once("exit", () => resolve());
      child.once("error", reject);
    }),
    10_000,
    "等待 Host 崩溃探针退出超时",
  );
}

function parityObservability() {
  return {
    schemaVersion: 1 as const,
    localEnabled: true as const,
    derivedFromSequence: 3,
    run: { status: "finished" as const, resumable: false },
    turns: { started: 1, completed: 1, active: 0 },
    calls: { started: 0, completed: 0, failed: 0, active: 0, durationMs: 0 },
    tools: [],
    errors: [],
    context: { budgets: 0, compactions: 0, failures: 0 },
    artifacts: { stored: 0, blocked: 0 },
    sharedState: { pendingControls: 0 },
    recovery: { resumable: false },
    telemetry: {
      mode: "DISABLED" as const,
      source: "default" as const,
      exporterLoaded: false,
      contentLevel: "metrics_only" as const,
      allowedFields: [],
      queued: 0,
      handedOff: 0,
      failed: 0,
      dropped: 0,
      duplicates: 0,
      shutdownTimedOut: false,
      deliverySemantics: "best_effort_handoff_not_delivery" as const,
      authorizedScopes: [],
    },
  };
}

async function waitForFinishedProjection(
  host: ProtocolHost,
  runId: string,
): Promise<{ outcome: unknown; recovery: unknown }> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const response = await host.handle({
      jsonrpc: "2.0",
      protocolVersion: "2.0",
      id: `query-${attempt}`,
      method: "query",
      params: { runId },
    });
    const projection = (response as { result?: { projection?: Record<string, unknown> } }).result
      ?.projection;
    if (projection?.status === "finished") {
      return { outcome: projection.outcome, recovery: projection.recovery };
    }
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error("等待 v2 完成态 Projection 超时");
}

function commonProtocolFacts(records: Awaited<ReturnType<FileRunStore["read"]>>): unknown[] {
  return records.flatMap<unknown>((record) => {
    if (record.kind === "event") return [{ kind: record.kind, payload: record.payload }];
    if (record.kind === "finish") {
      return [{ kind: record.kind, outcome: (record.payload as { outcome?: unknown }).outcome }];
    }
    if (record.kind === "start") return [{ kind: record.kind, configName: "parity" }];
    return [];
  });
}

async function initializeV2(host: ProtocolHost, configDir?: string): Promise<void> {
  configDir ??= await mkdtemp(path.join(tmpdir(), "coremind-host-isolated-"));
  await initializeV2With(host, {
    config: { schemaVersion: 2, name: "demo", agents: { main: {} } },
    configDir,
  });
}

async function initializeV2With(
  host: ProtocolHost,
  options: { config: unknown; configDir: string; cwd?: string },
): Promise<void> {
  await host.handle({
    jsonrpc: "2.0",
    id: "init-v2",
    method: "initialize",
    params: {
      protocolRange: { minVersion: "2.0", maxVersion: "2.0" },
      config: options.config,
      configDir: options.configDir,
      ...(options.cwd ? { cwd: options.cwd } : {}),
    },
  });
}

function coreRuntimeInput(options: CoreMindRuntimeOptions): unknown {
  return {
    config: options.config,
    configDir: options.configDir,
    cwd: options.cwd,
    initialPrompt: options.initialPrompt,
    runId: options.runId,
    resumeRunId: options.resumeRunId,
    sessionId: options.sessionId,
  };
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message = "等待 RunHandle 超时",
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function demoFingerprint(): string {
  return fingerprintRunConfig(
    parseAndValidate({ schemaVersion: 2, name: "demo", agents: { main: {} } }).config,
  );
}
