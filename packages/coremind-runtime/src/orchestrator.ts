import type { WorkflowStep } from "coremind-config";
import type { AgentDriver } from "./agent-driver.js";
import { CoreMindError } from "./errors.js";
import { type CoreMindEvent, extractAgentError, extractText } from "./events.js";
import { normalizeExecutionError } from "./execution-error.js";

/** 单个步骤的输出 */
export interface StepOutput {
  text: string;
  metadata: { agent: string; stepId: string };
}

export interface CompletedWorkflowStep {
  output: StepOutput;
  saveAs?: string;
}

export interface OrchestratorOptions {
  /**
   * agent 工厂：按名字创建独立实例（多 agent 按名字调用）。
   * 每个步骤使用独立实例执行——步骤之间通过 {{变量}} 传递结果，
   * 避免并发冲突，同时天然防止共享消息状态的竞态。
   */
  createAgent: (
    name: string,
    stepId?: string,
    signal?: AbortSignal,
  ) => AgentDriver | undefined | Promise<AgentDriver | undefined>;
  /** 事件转发 */
  events: (event: CoreMindEvent) => void;
  /** 首条用户输入，注册为 {{prompt}} 变量 */
  initialPrompt?: string;
  signal?: AbortSignal;
  /** 嵌套深度护栏（默认 8） */
  maxDepth?: number;
  /** 总步骤数护栏（默认 100） */
  maxSteps?: number;
  /** 单步骤超时毫秒（默认 300000 = 5 分钟；0 = 不超时） */
  stepTimeoutMs?: number;
  /** 工作流全局重试次数上限（默认 3） */
  maxRetries?: number;
  /** 恢复前已消耗的工作流重试次数。 */
  initialRetryCount?: number;
  /** 从 RunState 恢复出的稳定步骤；这些步骤不会重复执行。 */
  completedSteps?: ReadonlyMap<string, CompletedWorkflowStep>;
}

const INTERPOLATE_RE = /\{\{\s*([\p{ID_Continue}.-]+)\s*\}\}/gu;

/**
 * 简化编排引擎：顺序 / 并行 / if / switch / 多 agent 调用。
 * - 变量：{{var}} 插值；saveAs 输出注册为 <saveAs>.text
 * - 每个步骤经工厂创建独立 agent 实例执行
 * - 护栏：嵌套深度与总步骤数硬上限，防止多 agent 互相调用死循环
 */
export class Orchestrator {
  private readonly createAgent: OrchestratorOptions["createAgent"];
  private readonly events: (event: CoreMindEvent) => void;
  private readonly initialPrompt?: string;
  private readonly signal?: AbortSignal;
  private readonly maxDepth: number;
  private readonly maxSteps: number;
  private readonly stepTimeoutMs: number;
  private stepCount = 0;
  private readonly maxRetries: number;
  private retryCount = 0;
  private readonly completedSteps: ReadonlyMap<string, CompletedWorkflowStep>;

  /** outputs：saveAs → 输出（并行步骤共享） */
  readonly outputs = new Map<string, StepOutput>();
  /** 最后完成的步骤正文，独立于命名变量。 */
  transcript = "";
  /** 插值变量源（outputs 自动注册 + initialPrompt → prompt） */
  readonly variables = new Map<string, string>();

  constructor(
    private readonly steps: WorkflowStep[],
    opts: OrchestratorOptions,
  ) {
    this.createAgent = opts.createAgent;
    this.events = opts.events;
    this.initialPrompt = opts.initialPrompt;
    this.signal = opts.signal;
    this.maxDepth = opts.maxDepth ?? 8;
    this.maxSteps = opts.maxSteps ?? 100;
    this.stepTimeoutMs = opts.stepTimeoutMs ?? 300_000;
    this.maxRetries = opts.maxRetries ?? 3;
    this.retryCount = opts.initialRetryCount ?? 0;
    this.completedSteps = opts.completedSteps ?? new Map();
    this.stepCount = this.completedSteps.size;
    if (opts.initialPrompt !== undefined) {
      this.variables.set("prompt", opts.initialPrompt);
    }
    for (const completed of this.completedSteps.values()) {
      if (completed.saveAs) this.saveOutput(completed.saveAs, completed.output);
    }
  }

  /** 执行整个 workflow，返回 outputs */
  async run(): Promise<Map<string, StepOutput>> {
    this.transcript = (await this.runSteps(this.steps, 0))?.text ?? "";
    return this.outputs;
  }

  private async runSteps(
    steps: WorkflowStep[],
    depth: number,
    signal = this.signal,
  ): Promise<StepOutput | undefined> {
    let last: StepOutput | undefined;
    for (const step of steps) {
      last = await this.runStep(step, depth, signal);
    }
    return last;
  }

  private async runStep(
    step: WorkflowStep,
    depth: number,
    signal = this.signal,
  ): Promise<StepOutput> {
    if (signal?.aborted) {
      throw new CoreMindError("aborted", "执行已中止");
    }
    const completed = this.completedSteps.get(step.id);
    if (completed) {
      this.events({ type: "step_resumed", stepId: step.id });
      return this.restoredOutput(step, completed);
    }
    this.checkGuard(step, depth);
    this.stepCount += 1;

    switch (step.type) {
      case "prompt":
      case "call":
        return this.runAgentStep(step, depth, signal);
      case "parallel":
        return this.runParallelStep(step, depth, signal);
      case "if":
        return this.runIfStep(step, depth, signal);
      case "switch":
        return this.runSwitchStep(step, depth, signal);
    }
  }

  private restoredOutput(step: WorkflowStep, completed: CompletedWorkflowStep): StepOutput {
    // 旧记录里条件步骤保存空正文；从实际完成的分支读取，避免重新判断或执行。
    if (!completed.output.text && (step.type === "if" || step.type === "switch")) {
      const children =
        step.type === "if"
          ? [...step.then, ...(step.else ?? [])]
          : [...Object.values(step.cases).flat(), ...(step.default ?? [])];
      for (const child of children.reverse()) {
        const entry = this.completedSteps.get(child.id);
        if (entry) return this.restoredOutput(child, entry);
      }
    }
    return completed.output;
  }

  /**
   * 派发任务给某 agent（唯一执行 Agent 的地方；每步独立实例）。
   * 支持：单步超时护栏（stepTimeoutMs）、质量把关重试（retry.if 为真则重试）。
   */
  private async runAgentStep(
    step: Extract<WorkflowStep, { type: "prompt" | "call" }>,
    _depth: number,
    signal?: AbortSignal,
  ): Promise<StepOutput> {
    const retryCfg = step.retry;
    const maxAttempts = 1 + (retryCfg?.max ?? 1);
    this.events({ type: "step_start", stepId: step.id, kind: step.type });

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const input = this.interpolate(step.input);
        const text = await this.promptWithTimeout(step.agent, input, step.id, signal);
        const output: StepOutput = { text, metadata: { agent: step.agent, stepId: step.id } };

        const retryNeeded =
          retryCfg?.if !== undefined &&
          evaluateConditionTemplate(retryCfg.if, (operand) =>
            this.interpolateWithStepText(operand, text),
          );
        if (retryNeeded && attempt < maxAttempts) {
          if (this.retryCount >= this.maxRetries) {
            throw new CoreMindError(
              "retry_limit",
              `工作流重试次数达到上限（${this.maxRetries} 次），已中止：${step.id}`,
            );
          }
          this.retryCount += 1;
          this.events({
            type: "retry",
            scope: "workflow",
            attempt: this.retryCount,
            stepId: step.id,
          });
          this.events({
            type: "error",
            message: `步骤 ${step.id} 输出未通过质量检查，第 ${attempt} 次重试中`,
            fatal: false,
          });
          continue;
        }
        if (retryNeeded) {
          this.events({
            type: "error",
            message: `步骤 ${step.id} 重试 ${maxAttempts - 1} 次后仍未通过质量检查`,
            fatal: true,
          });
          throw new CoreMindError(
            "retry_exhausted",
            `步骤 ${step.id} 的已知不合格输出在重试耗尽后被拒绝`,
          );
        }
        if (step.saveAs) this.saveOutput(step.saveAs, output);
        this.events({
          type: "step_output",
          stepId: step.id,
          agent: step.agent,
          text: output.text,
          ...(step.saveAs ? { saveAs: step.saveAs } : {}),
        });
        this.events({ type: "step_end", stepId: step.id, ok: true });
        return output;
      } catch (error) {
        this.events({ type: "step_end", stepId: step.id, ok: false });
        throw error;
      }
    }
    throw new CoreMindError("step_limit", `步骤 ${step.id} 重试次数异常`);
  }

  /** 同一步骤的准备与模型执行共用期限；迟到工厂不能越过取消边界。 */
  private async promptWithTimeout(
    agentName: string,
    input: string,
    stepId: string,
    parentSignal?: AbortSignal,
  ): Promise<string> {
    const timeoutMs = this.stepTimeoutMs;
    const controller = new AbortController();
    const signal = parentSignal
      ? AbortSignal.any([parentSignal, controller.signal])
      : controller.signal;
    let agent: AgentDriver | undefined;
    let timer: NodeJS.Timeout | undefined;
    const onAbort = () => agent?.abort();
    signal.addEventListener("abort", onAbort, { once: true });
    const run = (async () => {
      signal.throwIfAborted();
      agent = await this.createAgent(agentName, stepId, signal);
      if (signal.aborted) {
        agent?.abort();
        signal.throwIfAborted();
      }
      if (!agent) {
        throw new CoreMindError(
          "unknown_agent",
          `workflow 引用了未定义的 agent：${agentName}（第 ${stepId} 步）`,
        );
      }
      const messageCursor = agent.messages().length;
      await agent.prompt(input);
      await agent.waitForIdle();
      signal.throwIfAborted();
      return extractSuccessfulText(agent, messageCursor);
    })();
    try {
      if (timeoutMs <= 0) return await run;
      return await Promise.race([
        run,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            const failure = new CoreMindError(
              "step_timeout",
              `步骤 ${stepId} 执行超时（${timeoutMs}ms），已中止`,
            );
            controller.abort(failure);
            reject(failure);
          }, timeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    }
  }

  /** 重试条件插值：{{text}} 指本步骤输出，其余变量走正常插值 */
  private interpolateWithStepText(expr: string, text: string): string {
    return expr.replace(INTERPOLATE_RE, (_m, name: string) => {
      if (name === "text") return text;
      return this.variables.get(name) ?? _m;
    });
  }

  /** 并行执行子步骤：共享 outputs/variables，事件按声明顺序聚合文本 */
  private async runParallelStep(
    step: Extract<WorkflowStep, { type: "parallel" }>,
    depth: number,
    parentSignal?: AbortSignal,
  ): Promise<StepOutput> {
    this.events({ type: "step_start", stepId: step.id, kind: "parallel" });
    const controller = new AbortController();
    const signal = parentSignal
      ? AbortSignal.any([parentSignal, controller.signal])
      : controller.signal;
    let firstFailure: { error: unknown } | undefined;
    const settled = await Promise.allSettled(
      step.steps.map((child) =>
        this.runStep(child, depth + 1, signal).catch((error: unknown) => {
          // 首错先取消同组，再等待所有收尾；清理错误不能覆盖原始失败。
          firstFailure ??= { error };
          controller.abort(error);
          throw error;
        }),
      ),
    );
    if (firstFailure) throw firstFailure.error;
    const results = settled.map((result) => (result as PromiseFulfilledResult<StepOutput>).value);
    const text = results
      .map((r) => r.text)
      .filter((t) => t.length > 0)
      .join("\n");
    const output: StepOutput = { text, metadata: { agent: "", stepId: step.id } };
    if (step.saveAs) this.saveOutput(step.saveAs, output);
    this.events({
      type: "step_output",
      stepId: step.id,
      agent: "",
      text,
      ...(step.saveAs ? { saveAs: step.saveAs } : {}),
    });
    this.events({ type: "step_end", stepId: step.id, ok: true });
    return output;
  }

  private async runIfStep(
    step: Extract<WorkflowStep, { type: "if" }>,
    depth: number,
    signal?: AbortSignal,
  ): Promise<StepOutput> {
    this.events({ type: "step_start", stepId: step.id, kind: "if" });
    const branch = evaluateConditionTemplate(step.condition, (operand) => this.interpolate(operand))
      ? step.then
      : step.else;
    return this.runBranch(step.id, branch, depth, signal);
  }

  private async runSwitchStep(
    step: Extract<WorkflowStep, { type: "switch" }>,
    depth: number,
    signal?: AbortSignal,
  ): Promise<StepOutput> {
    this.events({ type: "step_start", stepId: step.id, kind: "switch" });
    const value = this.variables.get(step.on) ?? "";
    // 命中判定：变量值包含 case 键（对长文本更实用）
    const hit = Object.keys(step.cases).find((key) => value.includes(key));
    const branch = hit === undefined ? step.default : step.cases[hit];
    return this.runBranch(step.id, branch, depth, signal);
  }

  private async runBranch(
    stepId: string,
    branch: WorkflowStep[] | undefined,
    depth: number,
    signal?: AbortSignal,
  ): Promise<StepOutput> {
    const output = branch && (await this.runSteps(branch, depth + 1, signal));
    const text = output?.text ?? "";
    this.events({ type: "step_output", stepId, agent: "", text });
    this.events({ type: "step_end", stepId, ok: true });
    return { text, metadata: { agent: "", stepId } };
  }

  private saveOutput(key: string, output: StepOutput): void {
    this.outputs.set(key, output);
    this.variables.set(`${key}.text`, output.text);
    // prompt 始终指首条用户输入；同名步骤的输出仍可通过 prompt.text 读取。
    if (key !== "prompt") this.variables.set(key, output.text);
  }

  /** {{var}} 插值：未命中变量原样保留 */
  private interpolate(text: string): string {
    return text.replace(INTERPOLATE_RE, (_m, name: string) => {
      return this.variables.get(name) ?? _m;
    });
  }

  private checkGuard(step: WorkflowStep, depth: number): void {
    if (depth > this.maxDepth) {
      throw new CoreMindError(
        "step_limit",
        `工作流嵌套过深（超过 ${this.maxDepth} 层），已中止：${step.id}`,
      );
    }
    if (this.stepCount >= this.maxSteps) {
      throw new CoreMindError("step_limit", `工作流步骤数超过上限（${this.maxSteps} 步），已中止`);
    }
  }
}

function extractSuccessfulText(agent: AgentDriver, messageCursor: number): string {
  const messages = agent.messages();
  const agentError = extractAgentError(messages);
  if (agentError) {
    throw normalizeExecutionError({
      role: "assistant",
      stopReason: "error",
      errorMessage: agentError,
    });
  }
  return extractText(messages.slice(messageCursor));
}

/** 求值无变量的条件字符串。 */
export function evalCondition(condition: string): boolean {
  return evaluateConditionTemplate(condition, (operand) => operand);
}

/** 先识别配置中的运算符，变量中的换行和符号始终作为操作数。 */
export function evaluateConditionTemplate(
  template: string,
  interpolate: (operand: string) => string,
): boolean {
  const expression = template.trim();
  const operator =
    /\scontains\s/.exec(expression) ?? /==/.exec(expression) ?? /!=/.exec(expression);
  if (!operator) {
    const value = interpolate(expression).trim();
    return value !== "" && value !== "false";
  }
  const left = interpolate(expression.slice(0, operator.index)).trim();
  const right = interpolate(expression.slice(operator.index + operator[0].length)).trim();
  if (operator[0] === "==") return left === right;
  if (operator[0] === "!=") return left !== right;
  return left.includes(right);
}
