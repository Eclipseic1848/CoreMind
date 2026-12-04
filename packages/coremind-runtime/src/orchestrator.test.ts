import { createModels } from "@earendil-works/pi-ai";
import {
  type FauxResponseStep,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import type { WorkflowStep } from "coremind-config";
import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import type { AgentDriver } from "./agent-driver.js";
import { type AgentBuildContext, buildAgentDriver } from "./agent-factory.js";
import { CoreMindError } from "./errors.js";
import { evalCondition, Orchestrator } from "./orchestrator.js";

let instanceCounter = 0;

/**
 * 构造一个响应固定文本的 Agent（每次 prompt 消耗一个响应）。
 * 注意：faux provider 的响应队列按 provider id 在模块级共享，
 * 因此每个实例必须使用唯一 provider id，避免并发实例互相干扰。
 */
function makeAgent(
  name: string,
  responses: FauxResponseStep[],
  tools: AgentBuildContext["tools"] = [],
): AgentDriver {
  instanceCounter += 1;
  const providerId = `faux-${name}-${instanceCounter}`;
  const models = createModels();
  const faux = fauxProvider({ provider: providerId });
  models.setProvider(faux.provider);
  faux.setResponses(responses);
  return buildAgentDriver(
    { systemPrompt: name },
    {
      models,
      model: faux.getModel(),
      tools,
      agentName: name,
      onEvent: () => undefined,
    },
  );
}

const events: string[] = [];
function track(event: { type: string }): void {
  events.push(event.type);
}

/**
 * 按名字 → 响应列表构建 agent 工厂。
 * 同一名字每次创建新实例，并按"已创建次数"切分响应——
 * 第 n 次创建的实例从响应列表第 n 个开始消费（模拟真实模型的顺序输出）。
 */
function run(
  steps: WorkflowStep[],
  defs: Record<string, FauxResponseStep[]>,
  initialPrompt?: string,
  maxSteps?: number,
  maxRetries?: number,
) {
  const counters = new Map<string, number>();
  return new Orchestrator(steps, {
    createAgent: (name) => {
      const responses = defs[name];
      if (!responses) return undefined;
      const index = counters.get(name) ?? 0;
      counters.set(name, index + 1);
      return makeAgent(name, responses.slice(index));
    },
    events: track,
    initialPrompt,
    ...(maxSteps !== undefined ? { maxSteps } : {}),
    ...(maxRetries !== undefined ? { maxRetries } : {}),
  }).run();
}

describe("evalCondition", () => {
  it("空串为假、字面量 true/false 直判", () => {
    expect(evalCondition("")).toBe(false);
    expect(evalCondition("true")).toBe(true);
    expect(evalCondition("false")).toBe(false);
  });

  it("contains / == / != 比较", () => {
    expect(evalCondition("abc contains b")).toBe(true);
    expect(evalCondition("abc contains z")).toBe(false);
    expect(evalCondition("a == a")).toBe(true);
    expect(evalCondition("a != b")).toBe(true);
    expect(evalCondition("a == b")).toBe(false);
    expect(evalCondition("FAIL\n原因 == PASS")).toBe(false);
    expect(evalCondition("首行\n尾行 contains 尾行")).toBe(true);
  });

  it("其他非空内容为真", () => {
    expect(evalCondition("任何内容")).toBe(true);
  });
});

describe("Orchestrator", () => {
  it("相等条件将右侧含 contains 的完整文本当作比较值", async () => {
    const outputs = await run(
      [
        {
          id: "route",
          type: "if",
          condition: "{{prompt}} == file contains data",
          then: [{ id: "yes", type: "call", agent: "a", input: "", saveAs: "yes" }],
          else: [{ id: "no", type: "call", agent: "a", input: "", saveAs: "no" }],
        },
      ],
      { a: [fauxAssistantMessage("结果")] },
      "file contains data (draft)",
    );
    expect([...outputs.keys()]).toEqual(["no"]);
  });

  it("重试条件将右侧含等号的完整文本当作比较值", async () => {
    const outputs = await run(
      [
        {
          id: "review",
          type: "call",
          agent: "a",
          input: "",
          saveAs: "review",
          retry: { max: 1, if: "{{text}} != score == final" },
        },
      ],
      { a: [fauxAssistantMessage("draft"), fauxAssistantMessage("score == final")] },
    );
    expect(outputs.get("review")?.text).toBe("score == final");
  });

  it.each([false, true])("同名步骤保留首条输入并可读取摘要（恢复：%s）", async (resuming) => {
    const review = makeAgent("review", [fauxAssistantMessage("已复核")]);
    const summary = { text: "摘要", metadata: { agent: "draft", stepId: "draft" } };
    const outputs = await new Orchestrator(
      [
        { id: "draft", type: "prompt", agent: "draft", input: "{{prompt}}", saveAs: "prompt" },
        {
          id: "review",
          type: "call",
          agent: "review",
          input: "{{prompt}} / {{prompt.text}}",
          saveAs: "review",
        },
      ],
      {
        initialPrompt: "原始任务",
        completedSteps: resuming
          ? new Map([["draft", { saveAs: "prompt", output: summary }]])
          : undefined,
        createAgent: (name) =>
          name === "review" ? review : makeAgent(name, [fauxAssistantMessage("摘要")]),
        events: () => {},
      },
    ).run();
    expect(outputs.get("prompt")).toEqual(summary);
    expect(review.messages().at(-2)?.content).toEqual([{ type: "text", text: "原始任务 / 摘要" }]);
  });
  it("if 和 retry 将回显中的换行、比较符作为普通文本", async () => {
    const text = "状态 == 原文\n第二行 contains 标记";
    const steps: WorkflowStep[] = [
      {
        id: "x",
        type: "prompt",
        agent: "a",
        input: "原文",
        saveAs: "x",
        retry: { max: 0, if: "{{text}} == RETRY" },
      },
      {
        id: "gate",
        type: "if",
        condition: "{{x.text}} == {{prompt}}",
        then: [{ id: "matched", type: "call", agent: "b", input: "相同", saveAs: "match" }],
      },
    ];
    const result = await run(
      steps,
      { a: [fauxAssistantMessage(text)], b: [fauxAssistantMessage("yes")] },
      text,
    );
    expect(result.get("match")?.text).toBe("yes");
  });

  it("switch 按声明顺序命中空字符串键", async () => {
    const result = await run(
      [
        {
          id: "gate",
          type: "switch",
          on: "prompt",
          cases: {
            "": [{ id: "yes", type: "call", agent: "a", input: "命中", saveAs: "match" }],
          },
        },
      ],
      { a: [fauxAssistantMessage("yes")] },
      "原文",
    );
    expect(result.get("match")?.text).toBe("yes");
  });

  it("条件与重试模板可以引用中文输出名", async () => {
    const result = await run(
      [
        { id: "source", type: "prompt", agent: "a", input: "起草", saveAs: "订单摘要" },
        {
          id: "gate",
          type: "if",
          condition: "{{订单摘要.text}} == 已确认",
          then: [
            {
              id: "review",
              type: "call",
              agent: "b",
              input: "复核",
              retry: { max: 0, if: "{{订单摘要}} != {{text}}" },
              saveAs: "复核",
            },
          ],
        },
      ],
      { a: [fauxAssistantMessage("已确认")], b: [fauxAssistantMessage("已确认")] },
    );
    expect(result.get("复核")?.text).toBe("已确认");
  });

  it("复用 Driver 时只保存本次尝试输出，旧历史和失败稿不污染重试条件或下游", async () => {
    const agent = makeAgent("main", [
      fauxAssistantMessage("旧历史"),
      fauxAssistantMessage("坏结果"),
      fauxAssistantMessage("好结果"),
      fauxAssistantMessage("下游结果"),
    ]);
    await agent.prompt("旧输入");
    await agent.waitForIdle();
    const recorded: Array<{ type: string; text?: string }> = [];
    const outputs = await new Orchestrator(
      [
        {
          id: "draft",
          type: "prompt",
          agent: "main",
          input: "起草",
          saveAs: "draft",
          retry: { max: 1, if: "{{text}} contains 坏" },
        },
        {
          id: "review",
          type: "call",
          agent: "main",
          input: "复核 {{draft.text}}",
          saveAs: "review",
        },
      ],
      { createAgent: () => agent, events: (event) => recorded.push(event) },
    ).run();

    expect(outputs.get("draft")?.text).toBe("好结果");
    expect(outputs.get("review")?.text).toBe("下游结果");
    expect(agent.messages().at(-2)?.content).toEqual([{ type: "text", text: "复核 好结果" }]);
    expect(
      recorded.filter((event) => event.type === "step_output").map((event) => event.text),
    ).toEqual(["好结果", "下游结果"]);
  });

  it.each([false, true])("多工具回合保留本步全部新增文本（存在历史：%s）", async (history) => {
    const executed: string[] = [];
    const agent = makeAgent(
      "main",
      [
        ...(history ? [fauxAssistantMessage("旧历史")] : []),
        fauxAssistantMessage([{ type: "text", text: "第一段" }, fauxToolCall("echo", {})]),
        fauxAssistantMessage([{ type: "text", text: "第二段" }, fauxToolCall("echo", {})]),
        fauxAssistantMessage("最终段"),
      ],
      [
        {
          name: "echo",
          label: "echo",
          description: "回显",
          parameters: Type.Object({}),
          execute: async (callId) => {
            executed.push(callId);
            return { content: [{ type: "text", text: "工具结果" }], details: {} };
          },
        },
      ],
    );
    if (history) {
      await agent.prompt("旧输入");
      await agent.waitForIdle();
    }
    const outputs = await new Orchestrator(
      [{ id: "current", type: "call", agent: "main", input: "新输入", saveAs: "current" }],
      { createAgent: () => agent, events: () => {} },
    ).run();

    expect(outputs.get("current")?.text).toBe("第一段第二段最终段");
    expect(executed).toHaveLength(2);
  });

  it("步骤执行异常向调用方抛出并标记失败", async () => {
    const recorded: Array<{ type: string; ok?: boolean }> = [];
    const failingAgent = {
      prompt: async () => {
        throw new Error("boom");
      },
      waitForIdle: async () => {},
      abort: () => {},
      messages: () => [],
      status: () => ({ running: false, pendingToolCalls: 0, queuedControls: 0 }),
      queueControl: () => {},
    } satisfies AgentDriver;
    const orchestrator = new Orchestrator(
      [{ id: "s1", type: "prompt", agent: "a", input: "触发失败" }],
      {
        createAgent: () => failingAgent,
        events: (event) => recorded.push(event),
      },
    );

    await expect(orchestrator.run()).rejects.toThrow("boom");
    expect(recorded).toContainEqual({ type: "step_end", stepId: "s1", ok: false });
  });

  it("顺序执行并保存输出、变量插值", async () => {
    const outputs = await run(
      [
        { id: "s1", type: "prompt", agent: "a", input: "第一问", saveAs: "first" },
        {
          id: "s2",
          type: "prompt",
          agent: "b",
          input: "请基于 {{first.text}} 处理",
          saveAs: "second",
        },
      ],
      {
        a: [fauxAssistantMessage("第一步结果")],
        b: [fauxAssistantMessage("基于：第一步结果 的第二步")],
      },
    );
    expect(outputs.get("first")?.text).toContain("第一步结果");
    expect(outputs.get("second")?.text).toContain("第二步");
    // 事件序列包含步骤边界
    expect(events).toContain("step_start");
    expect(events).toContain("step_end");
  });

  it("恢复时复用稳定步骤输出，只执行未完成步骤", async () => {
    const created: string[] = [];
    const recorded: string[] = [];
    const orchestrator = new Orchestrator(
      [
        { id: "s1", type: "prompt", agent: "a", input: "第一步", saveAs: "first" },
        {
          id: "s2",
          type: "prompt",
          agent: "b",
          input: "继续 {{first.text}}",
          saveAs: "second",
        },
      ],
      {
        createAgent: (name) => {
          created.push(name);
          return makeAgent(name, [fauxAssistantMessage("第二步完成")]);
        },
        events: (event) => recorded.push(event.type),
        completedSteps: new Map([
          [
            "s1",
            {
              saveAs: "first",
              output: { text: "第一步已落盘", metadata: { agent: "a", stepId: "s1" } },
            },
          ],
        ]),
      },
    );

    const outputs = await orchestrator.run();

    expect(created).toEqual(["b"]);
    expect(outputs.get("first")?.text).toBe("第一步已落盘");
    expect(outputs.get("second")?.text).toContain("第二步完成");
    expect(recorded).toContain("step_resumed");
  });

  it.each([
    { id: "skip", type: "if", condition: "false", then: [] },
    { id: "skip", type: "switch", on: "prompt", cases: { other: [] } },
  ] satisfies WorkflowStep[])("末步 $type 未命中时正文与步骤事件同为空", async (step) => {
    const outputs: string[] = [];
    const orchestrator = new Orchestrator(
      [{ id: "draft", type: "prompt", agent: "a", input: "起草", saveAs: "draft" }, step],
      {
        createAgent: (name) => makeAgent(name, [fauxAssistantMessage("草稿")]),
        events: (event) => {
          if (event.type === "step_output") outputs.push(event.text);
        },
      },
    );
    expect((await orchestrator.run()).get("draft")?.text).toBe("草稿");
    expect(outputs).toEqual(["草稿", ""]);
    expect(orchestrator.transcript).toBe(outputs.at(-1));
  });

  it("恢复旧条件步骤的最终正文，不重发已完成步骤", async () => {
    const completed = (stepId: string, text: string) => ({
      output: { text, metadata: { agent: "", stepId } },
    });
    const orchestrator = new Orchestrator(
      [
        {
          id: "if",
          type: "if",
          condition: "false",
          then: [],
          else: [
            {
              id: "switch",
              type: "switch",
              on: "prompt",
              cases: { chosen: [{ id: "final", type: "call", agent: "a", input: "" }] },
            },
          ],
        },
      ],
      {
        completedSteps: new Map([
          ["if", completed("if", "")],
          ["switch", completed("switch", "")],
          ["final", completed("final", "已完成")],
        ]),
        createAgent: () => {
          throw new Error("恢复不应执行 Agent");
        },
        events: track,
      },
    );
    expect((await orchestrator.run()).size).toBe(0);
    expect(orchestrator.transcript).toBe("已完成");
  });

  it("末步并行按声明顺序输出，即使后声明的步骤先完成", async () => {
    let releaseFirst!: () => void;
    const secondDone = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const completed: string[] = [];
    const orchestrator = new Orchestrator(
      [
        {
          id: "both",
          type: "parallel",
          steps: [
            { id: "first", type: "prompt", agent: "a", input: "A" },
            { id: "second", type: "call", agent: "b", input: "B" },
          ],
        },
      ],
      {
        createAgent: async (name) => {
          if (name === "a") await secondDone;
          return makeAgent(name, [fauxAssistantMessage(name)]);
        },
        events: (event) => {
          if (event.type === "step_output") {
            completed.push(event.stepId);
            if (event.stepId === "second") releaseFirst();
          }
        },
      },
    );
    expect((await orchestrator.run()).size).toBe(0);
    expect(completed).toEqual(["second", "first", "both"]);
    expect(orchestrator.transcript).toBe("a\nb");
  });

  it("if 分支：condition 命中 then", async () => {
    const outputs = await run(
      [
        { id: "s1", type: "prompt", agent: "a", input: "收集", saveAs: "changes" },
        {
          id: "s2",
          type: "if",
          condition: "{{changes.text}} contains 无",
          then: [{ id: "s3", type: "prompt", agent: "b", input: "写说明", saveAs: "report" }],
          else: [{ id: "s4", type: "prompt", agent: "b", input: "写正式周报", saveAs: "report" }],
        },
      ],
      {
        a: [fauxAssistantMessage("无任何变更")],
        b: [fauxAssistantMessage("生成了说明性周报")],
      },
    );
    expect(outputs.get("report")?.text).toContain("说明性");
  });

  it("if 分支：condition 未命中走 else", async () => {
    const outputs = await run(
      [
        { id: "s1", type: "prompt", agent: "a", input: "收集", saveAs: "changes" },
        {
          id: "s2",
          type: "if",
          condition: "{{changes.text}} contains 无",
          then: [{ id: "s3", type: "prompt", agent: "b", input: "写说明" }],
          else: [{ id: "s4", type: "prompt", agent: "b", input: "写正式周报", saveAs: "report" }],
        },
      ],
      {
        a: [fauxAssistantMessage("有 5 个提交")],
        b: [fauxAssistantMessage("正式周报完成")],
      },
    );
    expect(outputs.get("report")?.text).toContain("正式");
  });

  it("switch 分支：按变量包含值命中", async () => {
    const outputs = await run(
      [
        { id: "s1", type: "call", agent: "c", input: "分类", saveAs: "category" },
        {
          id: "s2",
          type: "switch",
          on: "category.text",
          cases: {
            投诉: [{ id: "s3", type: "call", agent: "r", input: "起草投诉回复", saveAs: "reply" }],
            咨询: [{ id: "s4", type: "call", agent: "r", input: "起草咨询回复", saveAs: "reply" }],
          },
        },
      ],
      {
        c: [fauxAssistantMessage("投诉")],
        r: [fauxAssistantMessage("投诉回复草稿")],
      },
    );
    expect(outputs.get("reply")?.text).toContain("投诉");
  });

  it("parallel 并行执行并聚合输出（同一 agent 多子步骤）", async () => {
    const outputs = await run(
      [
        {
          id: "p1",
          type: "parallel",
          steps: [
            { id: "p2", type: "prompt", agent: "col", input: "构建", saveAs: "build" },
            { id: "p3", type: "prompt", agent: "col", input: "测试", saveAs: "tests" },
          ],
          saveAs: "checks",
        },
        { id: "p4", type: "call", agent: "w", input: "写周报 {{checks.text}}", saveAs: "report" },
      ],
      {
        col: [fauxAssistantMessage("构建成功"), fauxAssistantMessage("测试 12 通过")],
        w: [fauxAssistantMessage("周报完成")],
      },
    );
    expect(outputs.get("build")?.text).toContain("构建成功");
    expect(outputs.get("tests")?.text).toContain("测试");
    expect(outputs.get("checks")?.text).toContain("构建成功");
    expect(outputs.get("checks")?.text).toContain("测试");
    expect(outputs.get("report")?.text).toContain("周报");
  });

  it("多 agent 互相调用（call 步骤 + {{prompt}} 变量）", async () => {
    const outputs = await run(
      [
        { id: "d", type: "call", agent: "an", input: "诊断 {{prompt}}", saveAs: "diag" },
        { id: "f", type: "call", agent: "pa", input: "修复：{{diag.text}}", saveAs: "fix" },
      ],
      {
        an: [fauxAssistantMessage("根因分析")],
        pa: [fauxAssistantMessage("修复完成")],
      },
      "系统报错",
    );
    expect(outputs.get("diag")?.text).toContain("根因");
    expect(outputs.get("fix")?.text).toContain("修复");
  });

  it("引用未定义 agent 抛 CoreMindError", async () => {
    await expect(
      run([{ id: "s1", type: "prompt", agent: "ghost", input: "hi" }], {
        a: [fauxAssistantMessage("x")],
      }),
    ).rejects.toThrow(CoreMindError);
  });

  it("嵌套深度超限抛 step_limit", async () => {
    // 构造深嵌套：parallel 内嵌 parallel，深度 12 层（超过默认 8）
    let steps: WorkflowStep[] = [{ id: "s0", type: "prompt", agent: "a", input: "x" }];
    for (let i = 1; i <= 12; i++) {
      steps = [{ id: `s${i}`, type: "parallel", steps }];
    }
    await expect(run(steps, { a: [fauxAssistantMessage("x")] })).rejects.toThrow(CoreMindError);
  });

  it("步骤超时抛 step_timeout（abort 中止挂起的 agent）", async () => {
    const hanging = {
      prompt: () => new Promise<void>(() => {}),
      waitForIdle: () => new Promise<void>(() => {}),
      abort: () => {},
      messages: () => [],
      status: () => ({ running: true, pendingToolCalls: 0, queuedControls: 0 }),
      queueControl: () => {},
    } satisfies AgentDriver;
    const orchestrator = new Orchestrator([{ id: "s1", type: "prompt", agent: "a", input: "x" }], {
      createAgent: () => hanging,
      events: track,
      stepTimeoutMs: 50,
    });
    try {
      await orchestrator.run();
      expect.unreachable("步骤应超时");
    } catch (e) {
      expect((e as CoreMindError).code).toBe("step_timeout");
    }
  });

  it("retry：输出不达标自动重试，达标后通过", async () => {
    const steps: WorkflowStep[] = [
      {
        id: "s1",
        type: "prompt",
        agent: "a",
        input: "x",
        saveAs: "s1",
        retry: { max: 2, if: "{{text}} contains 坏" },
      },
    ];
    const defs = {
      a: [
        fauxAssistantMessage("坏结果1"),
        fauxAssistantMessage("坏结果2"),
        fauxAssistantMessage("好结果"),
      ],
    };
    const outputs = await run(steps, defs);
    expect(outputs.get("s1")?.text).toContain("好结果");
  });

  it("retry：耗尽后拒绝已知不合格输出", async () => {
    const steps: WorkflowStep[] = [
      {
        id: "s1",
        type: "prompt",
        agent: "a",
        input: "x",
        saveAs: "s1",
        retry: { max: 1, if: "{{text}} contains 坏" },
      },
    ];
    const defs = { a: [fauxAssistantMessage("坏1"), fauxAssistantMessage("坏2")] };
    await expect(run(steps, defs)).rejects.toMatchObject({ code: "retry_exhausted" });
  });

  it("全局重试预算优先于步骤自身 retry.max", async () => {
    const steps: WorkflowStep[] = [
      {
        id: "s1",
        type: "prompt",
        agent: "a",
        input: "x",
        retry: { max: 2, if: "{{text}} contains 坏" },
      },
    ];
    const defs = { a: [fauxAssistantMessage("坏1"), fauxAssistantMessage("坏2")] };

    await expect(run(steps, defs, undefined, undefined, 0)).rejects.toMatchObject({
      code: "retry_limit",
    });
  });

  it("maxSteps 精确边界：恰好 maxSteps 步通过、超过抛 step_limit", async () => {
    const steps: WorkflowStep[] = [
      { id: "s1", type: "prompt", agent: "a", input: "x" },
      { id: "s2", type: "prompt", agent: "a", input: "y" },
    ];
    const defs = { a: [fauxAssistantMessage("1"), fauxAssistantMessage("2")] };
    // 恰好 2 步（maxSteps=2）通过
    await expect(run(steps, defs, undefined, 2)).resolves.toBeDefined();
    // 第 2 步超限（maxSteps=1）抛 step_limit
    await expect(run(steps, defs, undefined, 1)).rejects.toThrow(CoreMindError);
  });
});
