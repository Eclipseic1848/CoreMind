import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createModels } from "@earendil-works/pi-ai";
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { describe, expect, it } from "vitest";
import { protectContext } from "./context.js";
import { CoreMindSession, migrateLegacySession } from "./session.js";
import { SessionFileSystem } from "./session-v4/file-system.js";
import { JsonlSessionRepo, prepareCompaction } from "./session-v4/index.js";

function makeDir(): string {
  return mkdtempSync(path.join(tmpdir(), "coremind-session-"));
}

const cwd = process.cwd();

function writeLegacySession(
  dir: string,
  sessionId: string,
  entries: Record<string, unknown>[],
): string {
  const file = path.join(dir, `${sessionId}.jsonl`);
  const header = {
    type: "session",
    version: 3,
    id: sessionId,
    timestamp: "2026-08-10T00:00:00.000Z",
    cwd,
  };
  writeFileSync(
    file,
    `${[header, ...entries].map((item) => JSON.stringify(item)).join("\n")}\n`,
    "utf8",
  );
  return file;
}

function legacyMessage(id: string, parentId: string | null, text: string): Record<string, unknown> {
  return {
    type: "message",
    id,
    parentId,
    timestamp: "2026-08-10T00:00:01.000Z",
    message: { id: `message-${id}`, role: "user", content: [{ type: "text", text }] },
  };
}

describe("CoreMindSession（二期会话树存储）", () => {
  it("按 ID 打开、新建只读取目标日志，目标头损坏仍报错", async () => {
    const dir = makeDir();
    const damaged = await CoreMindSession.open({ dir, cwd, sessionId: "prefix_healthy" });
    writeFileSync(damaged.filePath, "", "utf8");
    const opts = { dir, cwd, sessionId: "healthy" };
    expect((await CoreMindSession.open(opts)).isNew).toBe(true);
    expect((await CoreMindSession.open(opts)).isNew).toBe(false);
    await expect(CoreMindSession.open({ ...opts, sessionId: "prefix_healthy" })).rejects.toThrow(
      "header",
    );
  });
  it("同一持有者的并发追加仍有序完成，纯读打开不长期占用写身份", async () => {
    const dir = makeDir();
    const opts = { dir, sessionId: "one-holder", cwd };
    const session = await CoreMindSession.open(opts);
    await CoreMindSession.open(opts);
    await Promise.all([
      session.appendMessages([{ role: "user", content: "第一条", timestamp: 1 }]),
      session.appendMessages([{ role: "user", content: "第二条", timestamp: 2 }]),
    ]);
    const reopened = await CoreMindSession.open(opts);
    expect((await reopened.branchEntries()).map((entry) => entry.seq)).toEqual([1, 2]);
    expect((await reopened.buildContext()).messages.map(textOf)).toEqual(["第一条", "第二条"]);
  });

  it.each(["message", "maintenance", "compaction"] as const)(
    "不同持有者推进后，旧快照的 %s 写入在落盘前拒绝",
    async (mutation) => {
      const dir = makeDir();
      const opts = { dir, sessionId: "shared", cwd };
      const first = await CoreMindSession.open(opts);
      const stale = await CoreMindSession.open(opts);
      await first.appendMessages([{ role: "user", content: "已确认的新消息", timestamp: 1 }]);
      const confirmed = readFileSync(first.filePath, "utf8");
      const writing =
        mutation === "message"
          ? stale.appendMessages([{ role: "user", content: "旧分支", timestamp: 2 }])
          : mutation === "maintenance"
            ? stale.appendMaintenanceRecord({ status: "旧维护" })
            : stale.appendCompaction({
                summary: "旧摘要",
                retainedTail: [],
                tokensBefore: 100,
                details: { fingerprint: "old", rangeStartId: "m1", rangeEndId: "m1" },
              });
      await expect(writing).rejects.toMatchObject({ code: "session_snapshot_stale" });
      expect(readFileSync(first.filePath, "utf8")).toBe(confirmed);
      const fresh = await CoreMindSession.open(opts);
      await fresh.appendMessages([{ role: "user", content: "重新打开后接续", timestamp: 3 }]);
      expect((await fresh.branchEntries()).map((entry) => entry.seq)).toEqual([1, 2]);
      expect((await fresh.buildContext()).messages.map(textOf)).toEqual([
        "已确认的新消息",
        "重新打开后接续",
      ]);
    },
  );

  it("新建 → 落盘 → 重新打开恢复，消息一致（roundtrip）", async () => {
    const dir = makeDir();
    const opts = { dir, sessionId: "s1", cwd };
    expect(await CoreMindSession.exists(dir, "s1", cwd)).toBe(false);

    const created = await CoreMindSession.open(opts);
    expect(created.isNew).toBe(true);
    await created.appendMessages([
      { id: "m1", role: "user", content: [{ type: "text", text: "你好" }] },
      { id: "m2", role: "assistant", content: [{ type: "text", text: "世界" }] },
    ]);

    expect(await CoreMindSession.exists(dir, "s1", cwd)).toBe(true);

    // 重新打开（恢复语义），视图与存储一致
    const resumed = await CoreMindSession.open(opts);
    expect(resumed.isNew).toBe(false);
    const ctx = await resumed.buildContext();
    expect(ctx.messages).toHaveLength(2);
    expect(ctx.messages[0]).toMatchObject({ role: "user" });

    // 恢复后继续追加：历史不重复
    await resumed.appendMessages([
      { id: "m3", role: "user", content: [{ type: "text", text: "继续" }] },
    ]);
    const ctx2 = await resumed.buildContext();
    expect(ctx2.messages).toHaveLength(3);
  });

  it("落盘带 undefined 字段的工具结果消息时不抛错（assertJsonSerializable 通过）", async () => {
    const dir = makeDir();
    const cm = await CoreMindSession.open({ dir, sessionId: "s1", cwd });
    // pi-agent 的 toolResult 消息可能携带值为 undefined 的 details/usage 字段；
    // JSON.stringify 会省略它们，但会话存储的 assertJsonSerializable 会拒绝 undefined 值字段
    const toolResult = {
      role: "toolResult",
      toolCallId: "call-read",
      toolName: "read",
      content: [{ type: "text", text: "文件内容" }],
      details: undefined,
      usage: undefined,
    };

    await expect(cm.appendMessages([toolResult])).resolves.not.toThrow();
    const ctx = await cm.buildContext();
    expect(ctx.messages).toHaveLength(1);
    expect(ctx.messages[0]).toMatchObject({ role: "toolResult", toolName: "read" });
  });

  it("非法 sessionId（路径穿越防护）抛 CoreMindError", async () => {
    const dir = makeDir();
    await expect(CoreMindSession.open({ dir, sessionId: "../../evil", cwd })).rejects.toThrow(
      "会话 id",
    );
    await expect(CoreMindSession.exists(dir, "../../evil", cwd)).rejects.toThrow("会话 id");
  });

  it("不存在的会话 open 时新建，文件路径符合约定", async () => {
    const dir = makeDir();
    const cm = await CoreMindSession.open({ dir, sessionId: "s2", cwd });
    expect(cm.isNew).toBe(true);
    expect(cm.filePath).toBe(path.join(dir, "s2.jsonl"));
    expect(existsSync(cm.filePath)).toBe(true);
  });

  it("无法识别的旧公开路径拒绝静默覆盖", async () => {
    const dir = makeDir();
    writeFileSync(path.join(dir, "broken.jsonl"), "{不是有效记录", "utf8");

    expect(await CoreMindSession.exists(dir, "broken", cwd)).toBe(true);
    await expect(CoreMindSession.open({ dir, sessionId: "broken", cwd })).rejects.toThrow(
      "不是有效 JSON",
    );
  });

  it("v3 会话先备份再迁移，恢复上下文且重复打开幂等", async () => {
    const dir = makeDir();
    const file = writeLegacySession(dir, "legacy", [
      legacyMessage("old-1", null, "旧问题"),
      legacyMessage("old-2", "old-1", "旧补充"),
    ]);
    const original = readFileSync(file, "utf8");

    const migrated = await CoreMindSession.open({ dir, sessionId: "legacy", cwd });
    expect(migrated.isNew).toBe(false);
    expect(readFileSync(`${file}.v3.backup`, "utf8")).toBe(original);
    expect((await migrated.buildContext()).messages).toHaveLength(2);

    const reopened = await CoreMindSession.open({ dir, sessionId: "legacy", cwd });
    expect(reopened.isNew).toBe(false);
    expect((await reopened.buildContext()).messages).toHaveLength(2);
    expect(readFileSync(`${file}.v3.backup`, "utf8")).toBe(original);
  });

  it("迁移故障发生在公开路径切换前时保留原文件，重试可收敛", async () => {
    const dir = makeDir();
    const sessionId = "legacy-crash";
    const file = writeLegacySession(dir, sessionId, [legacyMessage("old-1", null, "保留我")]);
    const original = readFileSync(file, "utf8");
    const env = new SessionFileSystem({ cwd });
    const repository = new JsonlSessionRepo({ fs: env, sessionsRoot: dir });

    await expect(
      migrateLegacySession({ dir, sessionId, cwd }, repository, file, {
        beforeAliasPublish: () => {
          throw new Error("注入故障");
        },
      }),
    ).rejects.toThrow("注入故障");
    expect(readFileSync(file, "utf8")).toBe(original);
    expect(readFileSync(`${file}.v3.backup`, "utf8")).toBe(original);

    const recovered = await CoreMindSession.open({ dir, sessionId, cwd });
    expect((await recovered.buildContext()).messages).toHaveLength(1);
  });

  it("无法无损表达的 v3 条目失败关闭且不改原文件", async () => {
    const dir = makeDir();
    const file = writeLegacySession(dir, "legacy-unsupported", [
      {
        type: "custom_message",
        id: "custom-1",
        parentId: null,
        timestamp: "2026-08-10T00:00:01.000Z",
        customType: "legacy",
        content: "不能静默丢弃",
      },
    ]);
    const original = readFileSync(file, "utf8");

    await expect(
      CoreMindSession.open({ dir, sessionId: "legacy-unsupported", cwd }),
    ).rejects.toThrow("无法无损迁移");
    expect(readFileSync(file, "utf8")).toBe(original);
    expect(readFileSync(`${file}.v3.backup`, "utf8")).toBe(original);
  });

  it("并发打开同一新会话只创建一个权威文件", async () => {
    const dir = makeDir();
    const opts = { dir, sessionId: "concurrent", cwd };
    const [first, second] = await Promise.all([
      CoreMindSession.open(opts),
      CoreMindSession.open(opts),
    ]);
    expect([first.isNew, second.isNew].sort()).toEqual([false, true]);
    await first.appendMessages([
      { id: "once", role: "user", content: [{ type: "text", text: "只写一次" }] },
    ]);
    expect((await second.buildContext()).messages).toHaveLength(0);
    const reopened = await CoreMindSession.open(opts);
    expect((await reopened.buildContext()).messages).toHaveLength(1);
  });

  // #283：通过正式入口修复断尾，公开路径必须始终指向保留完整前缀的同一文件。
  it.each([false, true])("断尾恢复保持公开 hardlink 与完整消息（迁移=%s）", async (legacy) => {
    const dir = makeDir();
    const sessionId = "tail-recovery";
    const opts = { dir, sessionId, cwd };
    if (legacy) writeLegacySession(dir, sessionId, [legacyMessage("old", null, "旧中文消息")]);
    const session = await CoreMindSession.open(opts);
    await session.appendMessages([
      { role: "user", content: [{ type: "text", text: "完整中文与表情🙂" }] },
    ]);
    const prefix = readFileSync(session.filePath);
    const identity = statSync(session.filePath);
    const repository = new JsonlSessionRepo({
      fs: new SessionFileSystem({ cwd }),
      sessionsRoot: dir,
    });
    const metadata = (await repository.list({ cwd })).find((item) => item.id === sessionId)!;
    expect(statSync(metadata.path).ino).toBe(identity.ino);
    // 尾部半个 UTF-8 字符属于未完成记录，不能破坏已完成的多字节前缀。
    appendFileSync(
      session.filePath,
      Buffer.concat([Buffer.from('{"kind":"entry","text":"', "utf8"), Buffer.from([0xe4, 0xb8])]),
    );

    const recovered = await CoreMindSession.open(opts);
    expect((await recovered.buildContext()).messages.map(textOf)).toEqual([
      ...(legacy ? ["旧中文消息"] : []),
      "完整中文与表情🙂",
    ]);
    expect(readFileSync(recovered.filePath)).toEqual(prefix);
    expect(readFileSync(metadata.path)).toEqual(prefix);
    expect(statSync(recovered.filePath).ino).toBe(identity.ino);
    expect(statSync(metadata.path).ino).toBe(identity.ino);
    const reopened = await CoreMindSession.open(opts);
    await reopened.appendMessages([{ role: "user", content: "恢复后继续" }]);
    expect((await (await CoreMindSession.open(opts)).buildContext()).messages.at(-1)).toMatchObject(
      {
        role: "user",
        content: "恢复后继续",
      },
    );
  });

  it("合法末行无换行只补分隔符，保留公开文件身份", async () => {
    const opts = { dir: makeDir(), sessionId: "no-newline", cwd };
    const session = await CoreMindSession.open(opts);
    await session.appendMessages([{ role: "user", content: "保留末行" }]);
    const prefix = readFileSync(session.filePath, "utf8");
    const identity = statSync(session.filePath);
    writeFileSync(session.filePath, prefix.slice(0, -1), "utf8");
    const reopened = await CoreMindSession.open(opts);
    expect((await reopened.buildContext()).messages.map(textOf)).toEqual(["保留末行"]);
    expect(readFileSync(session.filePath, "utf8")).toBe(prefix);
    expect(statSync(session.filePath).ino).toBe(identity.ino);
  });

  it("中间损坏仍拒绝，不截断或替换完整文件", async () => {
    const opts = { dir: makeDir(), sessionId: "middle-corrupt", cwd };
    const session = await CoreMindSession.open(opts);
    await session.appendMessages([{ role: "user", content: "完整消息" }]);
    const original = readFileSync(session.filePath, "utf8").split("\n");
    original.splice(1, 0, "{损坏的中间行");
    const corrupt = original.join("\n");
    writeFileSync(session.filePath, corrupt, "utf8");
    await expect(CoreMindSession.open(opts)).rejects.toThrow();
    expect(readFileSync(session.filePath, "utf8")).toBe(corrupt);
  });

  it("不同 inode 的公开 v4 文件仍拒绝覆盖", async () => {
    const opts = { dir: makeDir(), sessionId: "foreign-alias", cwd };
    const session = await CoreMindSession.open(opts);
    const original = readFileSync(session.filePath, "utf8");
    const identity = statSync(session.filePath);
    unlinkSync(session.filePath);
    writeFileSync(session.filePath, original, "utf8");
    expect(statSync(session.filePath).ino).not.toBe(identity.ino);
    await expect(CoreMindSession.open(opts)).rejects.toThrow();
    expect(readFileSync(session.filePath, "utf8")).toBe(original);
  });

  it("完整前缀含非法 UTF-8 时拒绝按替换字符扩展或截断原文件", async () => {
    const opts = { dir: makeDir(), sessionId: "invalid-prefix", cwd };
    const session = await CoreMindSession.open(opts);
    await session.appendMessages([{ role: "user", content: "字节前缀" }]);
    const bytes = readFileSync(session.filePath);
    const offset = bytes.indexOf(Buffer.from("字节前缀", "utf8"));
    expect(offset).toBeGreaterThan(0);
    bytes[offset] = 0xff;
    const corrupt = Buffer.concat([bytes, Buffer.from('{"kind":"entry"', "utf8")]);
    writeFileSync(session.filePath, corrupt);
    await expect(CoreMindSession.open(opts)).rejects.toThrow("非法 UTF-8");
    expect(readFileSync(session.filePath)).toEqual(corrupt);
  });

  it("maybeCompact：上下文超预算时生成摘要并替换视图（存储不变）", async () => {
    const dir = makeDir();
    const opts = { dir, sessionId: "s3", cwd };
    const cm = await CoreMindSession.open(opts);

    // 5 条长消息（估算 ≈ 1000 token，超过小窗口预算）
    const long = "字".repeat(800);
    const messages = Array.from({ length: 5 }, (_, i) => ({
      id: `m${i}`,
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: [{ type: "text" as const, text: `${long} 第${i}条` }],
    }));
    await cm.appendMessages(messages);
    expect((await cm.buildContext()).messages).toHaveLength(5);

    // faux 摘要模型（唯一 provider id，避免并发串扰）
    const models = createModels();
    const faux = fauxProvider({ provider: "faux-compact-1" });
    models.setProvider(faux.provider);
    faux.setResponses([fauxAssistantMessage("已压缩的会话摘要")]);

    const compressed = await cm.maybeCompact(models, faux.getModel(), 500, {
      enabled: true,
      reserveTokens: 100,
      keepRecentTokens: 50,
    });
    expect(compressed).toBe(true);

    // 视图被压缩替换（消息数减少）；重新打开仍可恢复（条目已持久化）
    const after = await cm.buildContext();
    expect(after.messages.length).toBeLessThan(5);
    const reopened = await CoreMindSession.open(opts);
    expect((await reopened.buildContext()).messages.length).toBeLessThan(5);
  });

  it("maybeCompact：上下文未超预算时不压缩", async () => {
    const dir = makeDir();
    const cm = await CoreMindSession.open({ dir, sessionId: "s4", cwd });
    await cm.appendMessages([
      { id: "x1", role: "user", content: [{ type: "text", text: "短消息" }] },
    ]);
    const models = createModels();
    const faux = fauxProvider({ provider: "faux-compact-2" });
    models.setProvider(faux.provider);
    faux.setResponses([fauxAssistantMessage("摘要")]);
    const compressed = await cm.maybeCompact(models, faux.getModel(), 1_000_000, {
      enabled: true,
      reserveTokens: 100,
    });
    expect(compressed).toBe(false);
  });

  it.each(["成功", "拒绝", "失败", "待决"])("摘要只记录有成功回执的修改：%s", async (status) => {
    const session = await CoreMindSession.open({ dir: makeDir(), sessionId: "file-facts", cwd });
    const receipt = (id: string, toolName: string, text: string, isError: boolean) => ({
      role: "toolResult",
      toolCallId: id,
      toolName,
      content: [{ type: "text" as const, text }],
      timestamp: 2,
      isError,
    });
    const messages = [
      { role: "user", content: "请写入 notes.txt 和 other.txt", timestamp: 0 },
      fauxAssistantMessage([
        fauxToolCall("write", { path: "notes.txt" }, { id: "first" }),
        fauxToolCall("edit", { path: "other.txt" }, { id: "second" }),
      ]),
      receipt("second", "edit", "已编辑", false),
      ...(status === "待决" ? [] : [receipt("first", "write", status, status !== "成功")]),
      { role: "user", content: "继续".repeat(100), timestamp: 3 },
    ];
    await session.appendMessages(messages);
    const models = createModels();
    const faux = fauxProvider({ tokensPerSecond: 0 });
    models.setProvider(faux.provider);
    faux.setResponses([fauxAssistantMessage("摘要")]);
    expect(
      await session.maybeCompact(models, faux.getModel(), 80, {
        reserveTokens: 40,
        keepRecentTokens: 5,
      }),
    ).toBe(true);
    const [entry] = (await session.branchEntries()).filter((entry) => entry.type === "compaction");
    const expected = status === "成功" ? ["notes.txt", "other.txt"] : ["other.txt"];
    expect(entry?.details).toMatchObject({ modifiedFiles: expected });
    expect(entry?.summary).toContain(`<modified-files>\n${expected.join("\n")}\n</modified-files>`);
    const local = protectContext(messages, {
      contextWindow: 80,
      reserveTokens: 40,
      keepRecentTokens: 5,
    });
    expect(local.messages[0]?.content).toContain(`已修改文件：${expected.join("；")}\n`);
    // 模拟升级前保存的清单：下一次压缩仍有原始请求和回执可核对。
    await session.appendMessages([{ role: "user", content: "再谈一轮", timestamp: 4 }]);
    const history = await session.branchEntries();
    const prior = history.find((item) => item.type === "compaction")!;
    prior.details = { readFiles: [], modifiedFiles: ["notes.txt", "other.txt"] };
    prior.summary = "旧摘要\n\n<modified-files>\nnotes.txt\nother.txt\n</modified-files>";
    const next = prepareCompaction(history, {
      enabled: true,
      reserveTokens: 40,
      keepRecentTokens: 1,
    });
    expect(next.ok && next.value?.previousSummary).toBe("旧摘要");
    expect(next.ok && [...next.value!.fileOps.edited].sort()).toEqual(expected);
  });

  it("currentSeq：空树为 0，追加消息与压缩条目后递增", async () => {
    const dir = makeDir();
    const cm = await CoreMindSession.open({ dir, sessionId: "s5", cwd });
    expect(await cm.currentSeq()).toBe(0);

    await cm.appendMessages([
      { id: "y1", role: "user", content: [{ type: "text", text: "第一条" }] },
    ]);
    const afterMessage = await cm.currentSeq();
    expect(afterMessage).toBeGreaterThan(0);

    await cm.appendCompaction({
      summary: "摘要",
      retainedTail: [],
      tokensBefore: 100,
      details: { fingerprint: "f", rangeStartId: "y1", rangeEndId: "y1" },
    });
    expect(await cm.currentSeq()).toBeGreaterThan(afterMessage);
  });

  it("appendCompaction：落盘 CoreMind 压缩条目，恢复视图按摘要替换历史", async () => {
    const dir = makeDir();
    const opts = { dir, sessionId: "s6", cwd };
    const cm = await CoreMindSession.open(opts);
    await cm.appendMessages([
      { id: "z1", role: "user", content: [{ type: "text", text: "被压缩的旧问题" }] },
      { id: "z2", role: "assistant", content: [{ type: "text", text: "被压缩的旧回答" }] },
      { id: "z3", role: "user", content: [{ type: "text", text: "保留的最近问题" }] },
    ]);

    const appended = await cm.appendCompaction({
      summary: "本地确定性摘要",
      retainedTail: [
        { id: "tail", role: "user", content: [{ type: "text", text: "保留的最近问题" }] },
      ],
      tokensBefore: 800,
      details: { fingerprint: "abc123", rangeStartId: "z1", rangeEndId: "z2" },
    });

    // 返回完整条目（含 seq / id / parentId），details 保留替换范围与指纹
    expect(appended).toMatchObject({
      type: "compaction",
      summary: "本地确定性摘要",
      tokensBefore: 800,
      details: { fingerprint: "abc123", rangeStartId: "z1", rangeEndId: "z2" },
    });
    expect(appended.seq).toBeGreaterThan(0);
    expect(typeof appended.id).toBe("string");

    // 视图：摘要 + 保留尾部替换了旧历史；重新打开仍可恢复（已持久化）
    const view = await cm.buildContext();
    expect(view.messages.map(textOf)).toEqual(["本地确定性摘要", "保留的最近问题"]);
    const reopened = await CoreMindSession.open(opts);
    const reopenedView = await reopened.buildContext();
    expect(reopenedView.messages.map(textOf)).toEqual(["本地确定性摘要", "保留的最近问题"]);

    // 历史条目仍在（追加不删除）；branchEntries 可用于投影与重建
    const entries = await reopened.branchEntries();
    expect(entries.map((entry) => entry.type)).toEqual([
      "message",
      "message",
      "message",
      "compaction",
    ]);
  });
});

function textOf(message: { role: string; content: unknown } | undefined): string {
  if (!message) return "";
  if (message.role === "user") {
    return typeof message.content === "string"
      ? message.content
      : (message.content as { type: string; text: string }[])
          .filter((item) => item.type === "text")
          .map((item) => item.text)
          .join("");
  }
  if (message.role === "assistant") {
    return (message.content as { type: string; text: string }[])
      .filter((item) => item.type === "text")
      .map((item) => item.text)
      .join("");
  }
  if (message.role === "compactionSummary") {
    return String((message as { summary?: string }).summary ?? "");
  }
  return "";
}
