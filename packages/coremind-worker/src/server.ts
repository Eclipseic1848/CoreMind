import { createHash } from "node:crypto";
import path from "node:path";
import {
  ChatSession,
  CheckpointManager,
  type CheckpointRecord,
  type ControlApplyResult,
  type ControlReceipt,
  type CoreMindConfig,
  CoreMindError,
  CoreMindRuntime,
  type CoreMindRuntimeOptions,
  type CoreMindToolDefinition,
  createMcpAuthentication,
  defineTool,
  FileRunStore,
  fingerprintRunConfig,
  inspectCheckpoint,
  loadConfigFile,
  type McpAuthentication,
  type ProtocolStartIdentity,
  parseAndValidate,
  type RunControlCommand,
  type RunResult,
  RunStateJournal,
  type RunStateRecord,
  restoreCheckpoint,
  type SecretResolver,
  TaskCallError,
  TaskExecutionError,
  type TaskRuntimeOptions,
  TaskSession,
  type TaskSessionOptions,
} from "coremind-ai";
import {
  buildProviderRuntime,
  ControlInbox,
  classifyExecutionError,
  enforceExecutionSecurity,
  ProjectionEngine,
  type ProtocolToolResultFact,
  prepareProjectCodeImports,
  prepareProtocolToolResultFact,
  type RunId,
  stripPrivateSkillPayload,
  validateRunFacts,
} from "coremind-ai/internal";
import {
  createErrorResponse,
  createEventNotification,
  createPythonToolCallNotification,
  createSuccessResponse,
  ERROR_CODES,
  negotiateProtocolV2,
  PROTOCOL_V2_SCHEMA_FINGERPRINT,
  PROTOCOL_VERSION,
  type ProtocolErrorResponse,
  type ProtocolRequest,
  type ProtocolSuccessResponse,
  type ProtocolV2CheckpointRequest,
  type ProtocolV2ControlRequest,
  type ProtocolV2EventsRequest,
  type ProtocolV2InitializeRequest,
  type ProtocolV2McpAuthRequest,
  type ProtocolV2McpAuthRequestNotification,
  type ProtocolV2McpAuthResult,
  ProtocolV2NegotiationError,
  type ProtocolV2QueryRequest,
  type ProtocolV2Request,
  type ProtocolV2RunHandle,
  type ProtocolV2SessionRequest,
  type ProtocolV2StartRequest,
  type ProtocolV2TaskRequest,
  type ProtocolV2ToolCallNotification,
  type ProtocolV2ToolCancelNotification,
  type ProtocolV2ToolRegisterRequest,
  type ProtocolV2ToolResultRequest,
  ProtocolV2ValidationError,
  type ProtocolV2VerificationRequestNotification,
  ProtocolValidationError,
  parseProtocolRequest,
  parseProtocolV2McpAuthRequestNotification,
  parseProtocolV2McpAuthResult,
  parseProtocolV2Request,
  parseProtocolV2SessionResult,
  parseProtocolV2TaskResult,
  parseRunSnapshot,
} from "coremind-protocol";

const PROTOCOL_V2_SERVER_CAPABILITIES = [
  "runHandle",
  "resumeOperations",
  "typedEvents",
  "cursorResume",
  "controlInbox",
  "projectionQuery",
  "checkpointOperations",
  "dynamicTools",
  "hostVerification",
  "mcpAuthentication",
  "toolDiscovery",
  "projectCodeTrust",
  "durableTasks",
  "sessionBranches",
] as const;
const PROTOCOL_V2_AVAILABLE_CONTROLS = [
  "cancel",
  "approval",
  "steering",
  "follow_up",
  "delegation_disposition",
  "verification",
] as const;
const PROTOCOL_V2_WORKER_TRANSITION = Symbol("worker-transition");

export type WorkerMessage =
  | ProtocolSuccessResponse
  | ProtocolErrorResponse
  | ProtocolV2ToolCallNotification
  | ProtocolV2ToolCancelNotification
  | ProtocolV2VerificationRequestNotification
  | ProtocolV2McpAuthRequestNotification
  | ReturnType<typeof createEventNotification>
  | ReturnType<typeof createPythonToolCallNotification>;

export type WorkerRuntime = Pick<CoreMindRuntime, "run"> & {
  acceptControl?: (command: RunControlCommand) => Promise<ControlReceipt>;
  applyPendingControls?: () => Promise<ControlReceipt[]>;
};
export type WorkerRuntimeFactory = (options: CoreMindRuntimeOptions) => Promise<WorkerRuntime>;

export interface WorkerServerOptions {
  send: (message: WorkerMessage) => void;
  runtimeFactory?: WorkerRuntimeFactory;
  runStoreFactory?: (directory: string) => ProtocolEventRunStore;
  secretResolver?: SecretResolver;
  /** 可信 Node 宿主预注册；RPC 只能引用 definitions 中的 type。 */
  tasks?: Pick<TaskSessionOptions, "definitions" | "documentSchemas"> & {
    runtime?: Omit<TaskRuntimeOptions, "config" | "configDir" | "approveProjectCode">;
  };
}

export interface ProtocolEventWindow {
  retainedFromSequence: number;
  latestSequence: number;
  records: RunStateRecord[];
}

export type ProtocolEventRunStore = FileRunStore & {
  readEventWindow?: (options: {
    runId: string;
    afterSequence: number;
    limit: number;
  }) => Promise<ProtocolEventWindow>;
};

interface InitializedState {
  config: CoreMindConfig;
  configDir: string;
  cwd: string;
  sessionId?: string;
  trustProjectCode: boolean;
  runStore: ProtocolEventRunStore;
}

interface PendingApproval {
  runId: string;
  resolve: (decision: "allow" | "deny") => void;
}

interface PendingToolCall {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  protocolV2?: { runId: string; registrationId: string; toolId: string };
  python?: { runId: string; callId: string };
  cleanup?: () => void;
}

interface RegisteredToolSpec {
  name: string;
  label?: string;
  description: string;
  parameters: unknown;
  effect: CoreMindToolDefinition["effect"];
  capability?: CoreMindToolDefinition["capability"];
  registrationId?: string;
  toolId?: string;
  definitionFingerprint?: string;
}

interface CheckpointRestoreFact {
  schemaVersion: 1;
  operationId: string;
  checkpointId: string;
  fingerprint: string;
  state: "started" | "committed";
}

/** 常驻 Node Protocol Host；stdio 只是它的传输适配器。 */
export class ProtocolHost {
  private readonly runtimeFactory: WorkerRuntimeFactory;
  private initialized?: InitializedState;
  private selectedProtocol?: typeof PROTOCOL_VERSION | "2.0";
  private readonly managementCapabilities = new Set<string>();
  private taskSession?: Promise<TaskSession>;
  private managementOperation?: Promise<unknown>;
  private managementController?: AbortController;
  private readonly toolSpecs = new Map<string, RegisteredToolSpec>();
  private readonly protocolV2ToolRegistrations = new Map<string, RegisteredToolSpec>();
  private readonly pendingApprovals = new Map<string, PendingApproval>();
  private readonly pendingToolCalls = new Map<string, PendingToolCall>();
  /** 取消只能停止等待；收到迟到结果前不能宣称宿主 callable 已静止。 */
  private readonly unsettledPythonCalls = new Map<string, { runId: string; callId: string }>();
  private readonly settledProtocolV2ToolResults = new Map<
    string,
    { runId: string; requestFingerprint: string; persisted: Promise<void> }
  >();
  private readonly closedProtocolV2ToolCalls = new Map<
    string,
    {
      runId: string;
      registrationId: string;
      toolId: string;
      resultId?: string;
      requestFingerprint?: string;
      persisted?: Promise<void>;
    }
  >();
  private readonly protocolV2Starts = new Map<
    string,
    {
      method: ProtocolV2StartRequest["method"];
      fingerprint: string;
      handle: ProtocolV2RunHandle;
    }
  >();
  private readonly pausedControlInboxes = new Map<string, Promise<ControlInbox>>();
  private readonly protocolV2RunTransitions = new Map<
    string | typeof PROTOCOL_V2_WORKER_TRANSITION,
    Promise<void>
  >();
  private activeController?: AbortController;
  private activeRuntime?: WorkerRuntime;
  private activeRunId?: string;
  /** 请求预生成的 runId（D-1）：首事件前 cancel 的可寻址值 */
  private requestedRunId?: string;
  private running = false;
  private closed = false;
  private activeExecutionCompletion?: Promise<void>;
  private resolveActiveExecution?: () => void;
  private lastExecutionQuiescent = true;
  private mcpAuthentication?: McpAuthentication;
  private mcpAuthenticationNegotiated = false;
  private readonly mcpAuthTransactions = new Map<
    string,
    {
      server: string;
      controller: AbortController;
      pending: boolean;
      notified: boolean;
      promise: Promise<ProtocolV2McpAuthResult>;
    }
  >();
  private readonly cancelledMcpAuthTransactions = new Set<string>();

  constructor(private readonly options: WorkerServerOptions) {
    this.runtimeFactory = options.runtimeFactory ?? CoreMindRuntime.create;
  }

  /** 传输断开只影响交付，不得反向污染 Runtime 或权威 Fact。 */
  private send(message: WorkerMessage): void {
    try {
      this.options.send(message);
    } catch {
      return;
    }
  }

  /** 供 stdio 使用：不等待长运行，以便继续接收 approve/cancel/tool_result。 */
  accept(value: unknown): void {
    void this.handle(value).then((response) => this.send(response));
  }

  async handle(value: unknown): Promise<ProtocolSuccessResponse | ProtocolErrorResponse> {
    if (
      this.closed &&
      !(
        typeof value === "object" &&
        value !== null &&
        "method" in value &&
        value.method === "close"
      )
    ) {
      return protocolError(rpcIdFrom(value), new CoreMindError("worker_closed", "worker 已关闭"));
    }
    if (isProtocolV2Initialize(value)) return this.handleProtocolV2Initialize(value);
    if (this.selectedProtocol === "2.0") {
      return isProtocolV2Envelope(value)
        ? this.handleProtocolV2(value)
        : createErrorResponse(
            rpcIdFrom(value),
            -32_601,
            "v2 连接不能混用 v1 request envelope",
            "protocol_version_mixed",
          );
    }
    let request: ProtocolRequest;
    try {
      request = parseProtocolRequest(value);
    } catch (error) {
      const id = rpcIdFrom(value);
      return createErrorResponse(
        id,
        -32_600,
        error instanceof Error ? error.message : String(error),
        "protocol_validation_failed",
      );
    }

    try {
      const result = await this.dispatch(request);
      if (request.method === "initialize") this.selectedProtocol = PROTOCOL_VERSION;
      return createSuccessResponse(request.id, result);
    } catch (error) {
      return protocolError(request.id, error);
    }
  }

  private async handleProtocolV2(
    value: unknown,
  ): Promise<ProtocolSuccessResponse | ProtocolErrorResponse> {
    let request: ProtocolV2Request;
    try {
      request = parseProtocolV2Request(value);
    } catch (error) {
      return protocolError(rpcIdFrom(value), error);
    }
    try {
      if (request.method === "run" || request.method === "chat" || request.method === "resume") {
        return createSuccessResponse(
          request.id,
          await this.withProtocolV2RunTransition(PROTOCOL_V2_WORKER_TRANSITION, () =>
            this.withProtocolV2RunTransition(request.params.runId, () =>
              this.beginProtocolV2Run(request),
            ),
          ),
        );
      }
      if (request.method === "task" || request.method === "session") {
        try {
          const result =
            request.method === "task"
              ? await this.handleTask(request)
              : await this.handleSessionNavigation(request);
          return createSuccessResponse(request.id, result);
        } catch (error) {
          const response = protocolError(request.id, error);
          const previous = response.error.data?.details;
          response.error.data = {
            ...response.error.data,
            details: {
              ...(previous && typeof previous === "object" ? previous : {}),
              operation: request.method,
              action: request.params.action,
              sessionId: request.params.sessionId,
              ...("taskId" in request.params ? { taskId: request.params.taskId } : {}),
              ...(error instanceof TaskExecutionError || error instanceof TaskCallError
                ? { taskCode: error.code }
                : {}),
            },
          };
          return response;
        }
      }
      if (request.method === "control") {
        return createSuccessResponse(
          request.id,
          await this.withProtocolV2RunTransition(request.params.runId, () =>
            this.acceptProtocolV2Control(request),
          ),
        );
      }
      if (request.method === "events") {
        return createSuccessResponse(request.id, await this.readProtocolV2Events(request));
      }
      if (request.method === "query") {
        return createSuccessResponse(request.id, await this.queryProtocolV2Projection(request));
      }
      if (request.method === "checkpoint") {
        const result =
          request.params.action === "create" || request.params.action === "restore"
            ? await this.withProtocolV2RunTransition(PROTOCOL_V2_WORKER_TRANSITION, () =>
                this.handleProtocolV2Checkpoint(request),
              )
            : await this.handleProtocolV2Checkpoint(request);
        return createSuccessResponse(request.id, result);
      }
      if (request.method === "tool_register") {
        return createSuccessResponse(request.id, this.registerProtocolV2Tool(request));
      }
      if (request.method === "tool_result") {
        return createSuccessResponse(
          request.id,
          await this.resolveProtocolV2ToolCall(request.params),
        );
      }
      if (request.method === "mcp_auth")
        return createSuccessResponse(request.id, await this.handleMcpAuthentication(request));
      return createErrorResponse(
        request.id,
        -32_601,
        "v2 连接已经完成 initialize",
        "protocol_version_mixed",
      );
    } catch (error) {
      return protocolError(request.id, error);
    }
  }

  private managementState(sessionId: string, capability: string): InitializedState {
    const state = this.requireInitialized();
    if (!this.managementCapabilities.has(capability))
      throw new CoreMindError("protocol_capability_missing", "未协商 " + capability + " 能力");
    if (sessionId !== (state.sessionId ?? "python-default"))
      throw new CoreMindError("session_navigation_invalid", "请求不属于初始化时绑定的会话");
    return state;
  }

  private managedOperation<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (
      this.running ||
      this.managementOperation ||
      this.protocolV2RunTransitions.has(PROTOCOL_V2_WORKER_TRANSITION)
    )
      throw new CoreMindError("worker_busy", "Worker 已有运行或会话操作");
    const controller = new AbortController();
    this.managementController = controller;
    const pending = Promise.resolve().then(() => {
      if (this.closed) throw new CoreMindError("worker_closed", "Worker 已关闭");
      return operation(controller.signal);
    });
    this.managementOperation = pending;
    return pending.finally(() => {
      if (this.managementOperation === pending) {
        this.managementOperation = undefined;
        this.managementController = undefined;
      }
    });
  }

  private openTasks(state: InitializedState): Promise<TaskSession> {
    if (!this.options.tasks)
      throw new CoreMindError("protocol_capability_missing", "宿主未注册任务定义");
    const options = this.options.tasks;
    this.taskSession ??= TaskSession.open({
      workspace: state.cwd,
      sessionId: state.sessionId ?? "python-default",
      definitions: options.definitions,
      documentSchemas: options.documentSchemas,
      ...(options.runtime
        ? {
            runtime: {
              ...options.runtime,
              // 回调源码无法反映闭包中的信任开关；把实际授权值绑定到持久身份。
              authorityVersion: createHash("sha256")
                .update(
                  JSON.stringify([
                    "coremind/worker-tasks/v1",
                    options.runtime.authorityVersion,
                    state.trustProjectCode,
                  ]),
                )
                .digest("hex"),
              config: state.config,
              configDir: state.configDir,
              // 信任任务注册不等于允许配置另外加载项目脚本。
              approveProjectCode: () => state.trustProjectCode,
            },
          }
        : {}),
    });
    return this.taskSession;
  }

  private async handleTask(request: ProtocolV2TaskRequest): Promise<unknown> {
    const params = request.params;
    const state = this.managementState(params.sessionId, "durableTasks");
    const operate = async () => {
      const tasks = await this.openTasks(state);
      const base = { schemaVersion: 1, sessionId: params.sessionId, action: params.action };
      let result: unknown;
      switch (params.action) {
        case "start":
          result = {
            ...base,
            taskId: params.taskId,
            task: await tasks.start(params as Parameters<TaskSession["start"]>[0]),
          };
          break;
        case "query":
          result = { ...base, taskId: params.taskId, task: tasks.query(params.taskId) ?? null };
          break;
        case "resume":
          result = { ...base, taskId: params.taskId, task: await tasks.resume(params.taskId) };
          break;
        case "cancel":
          result = { ...base, taskId: params.taskId, task: await tasks.cancel(params.taskId) };
          break;
        case "wake": {
          const woke = await tasks.wake(params.taskId, params.wakeId, params.sleepId);
          result = {
            ...base,
            taskId: params.taskId,
            wakeId: params.wakeId,
            sleepId: params.sleepId,
            task: woke.task,
            wakeStatus: woke.status,
          };
          break;
        }
        case "next_wake":
          result = { ...base, deadline: tasks.nextWake() ?? null };
          break;
        case "calls":
          result = { ...base, taskId: params.taskId, calls: tasks.calls(params.taskId) };
      }
      return parseProtocolV2TaskResult(result, params);
    };
    // 查询只读已提交快照；取消必须能在阶段 RPC 尚未返回时进入。
    return ["query", "next_wake", "calls", "cancel"].includes(params.action)
      ? operate()
      : this.managedOperation(operate);
  }

  private handleSessionNavigation(request: ProtocolV2SessionRequest): Promise<unknown> {
    const params = request.params;
    const state = this.managementState(params.sessionId, "sessionBranches");
    return this.managedOperation(async (signal) => {
      const config = persistentSessionConfig(state.config, state.configDir);
      if (!state.trustProjectCode)
        await prepareProjectCodeImports(config, state.configDir, () => false, signal);
      const runtime = await CoreMindRuntime.create({
        config,
        configDir: state.configDir,
        cwd: state.cwd,
        sessionId: params.sessionId,
        signal,
        secretResolver: this.options.secretResolver,
        approveProjectCode: () => state.trustProjectCode,
      });
      signal.throwIfAborted();
      const chat = new ChatSession(runtime, config.defaultAgent ?? Object.keys(config.agents)[0]!);
      const tree =
        params.action === "inspect"
          ? await chat.inspectSessionTree()
          : params.action === "create"
            ? await chat.createBranch(params.branchId, params.at)
            : params.action === "select"
              ? await chat.selectBranch(params.branchId)
              : await chat.fork(params.at);
      return parseProtocolV2SessionResult(
        {
          schemaVersion: 1,
          sessionId: params.sessionId,
          action: params.action,
          tree,
        },
        params,
      );
    });
  }

  private async handleMcpAuthentication(
    request: ProtocolV2McpAuthRequest,
  ): Promise<ProtocolV2McpAuthResult> {
    this.requireInitialized();
    if (!this.mcpAuthenticationNegotiated)
      throw new CoreMindError("protocol_capability_missing", "未协商 MCP 认证能力");
    const params = request.params;
    if (params.action === "cancel") {
      const transaction = this.mcpAuthTransactions.get(params.transactionId);
      const wasPending = transaction?.pending === true;
      if (transaction?.pending) {
        transaction.controller.abort();
        await Promise.allSettled([transaction.promise]);
      } else if (!transaction) {
        if (this.cancelledMcpAuthTransactions.size >= 256)
          throw new CoreMindError("mcp_auth_failed", "认证事务数量超过上限");
        this.cancelledMcpAuthTransactions.add(params.transactionId);
      }
      return parseProtocolV2McpAuthResult({
        schemaVersion: 1,
        action: "cancel",
        transactionId: params.transactionId,
        status: wasPending ? "cancelled" : "not_found",
      });
    }
    if (!this.mcpAuthentication)
      throw new CoreMindError("mcp_auth_required", "当前配置没有可交互认证的 MCP 服务");
    if (params.action === "logout") {
      for (const transaction of this.mcpAuthTransactions.values())
        if (transaction.server === params.server && transaction.pending)
          transaction.controller.abort();
      await this.mcpAuthentication.logout(params.server);
      await Promise.allSettled(
        [...this.mcpAuthTransactions.values()]
          .filter((transaction) => transaction.server === params.server && transaction.pending)
          .map((transaction) => transaction.promise),
      );
      return parseProtocolV2McpAuthResult({
        schemaVersion: 1,
        action: "logout",
        server: params.server,
        status: "logged_out",
      });
    }
    if (this.cancelledMcpAuthTransactions.has(params.transactionId))
      throw new CoreMindError("aborted", "认证事务在开始前已取消");
    const existing = this.mcpAuthTransactions.get(params.transactionId);
    if (existing) {
      if (existing.server !== params.server)
        throw new CoreMindError("mcp_auth_failed", "认证事务不能改绑服务");
      return existing.promise;
    }
    if (this.mcpAuthTransactions.size >= 256)
      throw new CoreMindError("mcp_auth_failed", "认证事务数量超过上限");
    const transaction = {
      server: params.server,
      controller: new AbortController(),
      pending: true,
      notified: false,
      promise: undefined as unknown as Promise<ProtocolV2McpAuthResult>,
    };
    this.mcpAuthTransactions.set(params.transactionId, transaction);
    transaction.promise = Promise.resolve()
      .then(async () => {
        if (this.closed || transaction.controller.signal.aborted)
          throw new CoreMindError("aborted", "认证事务已取消");
        const result = await this.mcpAuthentication!.login(params.server, {
          transactionId: params.transactionId,
          signal: transaction.controller.signal,
          onAuthorization: (authorization, signal) => {
            if (
              this.closed ||
              signal.aborted ||
              transaction.notified ||
              authorization.transactionId !== params.transactionId ||
              authorization.server !== params.server
            )
              throw new CoreMindError("mcp_auth_failed", "认证通知身份冲突");
            transaction.notified = true;
            const message = parseProtocolV2McpAuthRequestNotification({
              jsonrpc: "2.0",
              protocolVersion: "2.0",
              method: "mcp_auth_request",
              params: { schemaVersion: 1, ...authorization },
            });
            // 交互出口发送失败必须立即中止，不能吞错后继续等待用户。
            try {
              this.options.send(message);
            } catch {
              transaction.controller.abort();
              throw new CoreMindError("aborted", "认证交互出口已关闭");
            }
          },
        });
        if (this.closed || transaction.controller.signal.aborted)
          throw new CoreMindError("aborted", "认证事务已取消");
        return parseProtocolV2McpAuthResult({ schemaVersion: 1, action: "login", ...result });
      })
      .finally(() => {
        transaction.pending = false;
      });
    return transaction.promise;
  }

  private async withProtocolV2RunTransition<T>(
    transitionKey: string | typeof PROTOCOL_V2_WORKER_TRANSITION,
    operation: () => Promise<T>,
  ): Promise<T> {
    const previous = this.protocolV2RunTransitions.get(transitionKey) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.protocolV2RunTransitions.set(transitionKey, current);
    await previous;
    try {
      return await operation();
    } finally {
      release();
      if (this.protocolV2RunTransitions.get(transitionKey) === current) {
        this.protocolV2RunTransitions.delete(transitionKey);
      }
    }
  }

  private async beginProtocolV2Run(request: ProtocolV2StartRequest): Promise<ProtocolV2RunHandle> {
    if (this.managementOperation) throw new CoreMindError("worker_busy", "任务或会话导航尚未完成");
    if (this.closed) throw new CoreMindError("worker_closed", "worker 已关闭");
    const fingerprint = protocolV2StartFingerprint(request);
    const resumeOperation =
      request.method === "resume" ? request.params.resumeOperation : undefined;
    const existing = this.protocolV2Starts.get(request.params.runId);
    if (existing) {
      if (existing.fingerprint === fingerprint) return existing.handle;
      if (!resumeOperation && (request.method !== "resume" || existing.method === "resume")) {
        throw new CoreMindError(
          "run_id_conflict",
          `runId ${request.params.runId} 已绑定不同的 start 请求`,
        );
      }
    }
    const state = this.requireInitialized();
    const records = await state.runStore.read(request.params.runId);
    const persisted = persistedProtocolV2Start(records);
    if (resumeOperation) {
      const prior = records
        .map((record) => persistedProtocolV2Start([record]))
        .find((identity) => identity?.resumeOperation?.operationId === resumeOperation.operationId);
      if (prior) {
        if (prior.fingerprint !== fingerprint)
          throw new CoreMindError("run_id_conflict", "恢复操作标识已绑定不同参数");
        return protocolV2RunHandle(request.params.runId, prior.acceptedAt);
      }
      if (records.length === 0) throw new CoreMindError("unknown_run", "恢复操作引用未知 Run");
      if (
        records.at(-1)!.sequence !== resumeOperation.expectedSequence ||
        ProjectionEngine.project(records).status === "finished"
      ) {
        throw new CoreMindError("run_id_conflict", "恢复操作必须引用当前暂停或中断快照序号");
      }
    }

    const toolRegistrations = [...this.protocolV2ToolRegistrations.entries()]
      .map(([registrationId, spec]) => ({
        registrationId,
        toolId: spec.toolId!,
        name: spec.name,
        definitionFingerprint: spec.definitionFingerprint!,
      }))
      .sort((left, right) =>
        left.registrationId < right.registrationId
          ? -1
          : left.registrationId > right.registrationId
            ? 1
            : 0,
      );
    if (
      persisted &&
      request.method === "resume" &&
      sha256Canonical(persisted.toolRegistrations ?? []) !== sha256Canonical(toolRegistrations)
    ) {
      throw new CoreMindError(
        "run_id_conflict",
        `runId ${request.params.runId} 的动态工具身份与持久记录不一致`,
      );
    }
    if (persisted && !resumeOperation) {
      if (persisted.fingerprint === fingerprint) {
        if (ProjectionEngine.project(records).status === "interrupted") {
          const journal = new RunStateJournal(
            request.params.runId,
            state.runStore,
            records.at(-1)!.sequence,
          );
          journal.pause({ reason: "process_interrupted" });
          await journal.flush();
        }
        const handle = protocolV2RunHandle(request.params.runId, persisted.acceptedAt);
        return handle;
      }
      // 第一次 resume 合法地承接既有 run/chat；重复 resume 则仍由指纹约束。
      if (request.method !== "resume" || persisted.method === "resume") {
        throw new CoreMindError(
          "run_id_conflict",
          `runId ${request.params.runId} 已绑定不同的 start 请求`,
        );
      }
    } else if (!persisted && records.length > 0 && request.method !== "resume") {
      throw new CoreMindError(
        "run_id_conflict",
        `runId ${request.params.runId} 已存在但缺少可验证的 v2 start 身份`,
      );
    }
    if (this.running) throw new CoreMindError("worker_busy", "同一 worker 同时只允许一个运行");
    if (request.method === "resume") {
      ProjectionEngine.prepareResume(
        records,
        fingerprintRunConfig(state.config),
        request.params.input,
      );
    }
    const handle = protocolV2RunHandle(request.params.runId, new Date().toISOString());
    const protocolStart: ProtocolStartIdentity = {
      protocolVersion: "2.0",
      method: request.method,
      fingerprint,
      acceptedAt: handle.acceptedAt,
      toolRegistrations,
      ...(resumeOperation ? { resumeOperation } : {}),
    };
    const admission = new RunStateJournal(
      request.params.runId,
      state.runStore,
      records.at(-1)?.sequence ?? 0,
    );
    await admission.appendFact("admission", { protocolStart }, { durability: "critical" });
    if (this.closed) {
      if (request.method === "resume") admission.pause({ reason: "worker_closed" });
      else
        admission.finish({
          outcome: {
            status: "failed",
            finishReason: "worker_closed",
            error: { code: "worker_closed", message: "worker 在准入期间关闭" },
          },
        });
      await admission.flush();
      throw new CoreMindError("worker_closed", "worker 已关闭");
    }
    this.protocolV2Starts.set(request.params.runId, {
      method: request.method,
      fingerprint,
      handle,
    });
    const completion =
      request.method === "chat"
        ? this.executeRun(
            request.params.message,
            request.params.agent,
            true,
            undefined,
            request.params.runId,
            protocolStart,
          )
        : this.executeRun(
            request.params.input,
            undefined,
            false,
            request.method === "resume" ? request.params.runId : undefined,
            request.params.runId,
            protocolStart,
          );
    // 后台错误已由 executeRun 在释放运行状态前持久化；Handle 调用方通过 query 读取。
    void completion.catch(() => {});
    return handle;
  }

  private async acceptProtocolV2Control(
    request: ProtocolV2ControlRequest,
  ): Promise<ControlReceipt> {
    const activeRunId = this.activeRunId ?? this.requestedRunId;
    if (
      (request.params.type === "delegation_disposition" ||
        request.params.type === "verification") &&
      (!this.running || activeRunId !== request.params.runId)
    ) {
      try {
        return await (await this.pausedControlInbox(request.params.runId)).accept(request.params);
      } finally {
        this.pausedControlInboxes.delete(request.params.runId);
      }
    }
    const runtime = await this.waitForActiveRuntime(request.params.runId);
    if (!runtime.acceptControl) {
      throw new CoreMindError("control_unavailable", "当前 Runtime 不支持持久 ControlInbox");
    }
    return runtime.acceptControl(request.params);
  }

  private async pausedControlInbox(runId: string): Promise<ControlInbox> {
    const existing = this.pausedControlInboxes.get(runId);
    if (existing) return existing;
    const state = this.requireInitialized();
    const created = (async () => {
      const records = await state.runStore.read(runId);
      if (records.length === 0) {
        throw new CoreMindError("unknown_run", `未找到 runId：${runId}`);
      }
      const projection = ProjectionEngine.project(records);
      if (projection.status !== "paused") {
        throw new CoreMindError(
          "control_unavailable",
          `runId ${runId} 不处于可接收离线控制的暂停态`,
        );
      }
      return new ControlInbox({
        runId: runId as RunId,
        journal: new RunStateJournal(runId, state.runStore, records.at(-1)!.sequence),
        records,
        // 离线 Host 只能持久接收；身份与业务语义在恢复后由 Runtime 验证和应用。
        apply: async () => "accepted",
      });
    })();
    this.pausedControlInboxes.set(runId, created);
    try {
      return await created;
    } catch (error) {
      if (this.pausedControlInboxes.get(runId) === created) {
        this.pausedControlInboxes.delete(runId);
      }
      throw error;
    }
  }

  private async readProtocolV2Events(request: ProtocolV2EventsRequest): Promise<unknown> {
    const state = this.requireInitialized();
    let records = await state.runStore.read(request.params.runId);
    if (records.length === 0) {
      throw new CoreMindError("unknown_run", `未找到 runId：${request.params.runId}`);
    }
    let latestSequence = records.at(-1)!.sequence;
    if (request.params.afterSequence > latestSequence) {
      validateRunFacts(records);
      throw new CoreMindError(
        "cursor_ahead",
        `afterSequence ${request.params.afterSequence} 超过当前最新 sequence ${latestSequence}`,
      );
    }
    const limit = request.params.limit ?? 100;
    const window = state.runStore.readEventWindow
      ? await state.runStore.readEventWindow({
          runId: request.params.runId,
          afterSequence: request.params.afterSequence,
          limit,
        })
      : {
          retainedFromSequence: records[0]!.sequence,
          latestSequence,
          records: records.slice(
            request.params.afterSequence,
            request.params.afterSequence + limit,
          ),
        };
    // 窗口读取期间可发生追加。仅补读一次，并把校验、终态屏障和过期游标投影固定在窗口水位。
    if (Number.isSafeInteger(window.latestSequence) && window.latestSequence > latestSequence) {
      records = (await state.runStore.read(request.params.runId)).slice(0, window.latestSequence);
      latestSequence = records.at(-1)?.sequence ?? 0;
    }
    validateRunFacts(records);
    validateProtocolEventWindow(window, latestSequence);
    if (request.params.afterSequence < window.retainedFromSequence - 1) {
      await waitForPublishedTerminal(
        records,
        this.protocolV2Starts.get(request.params.runId)?.fingerprint,
        this.activeExecutionCompletion,
      );
      throw new ProtocolCursorExpiredError({
        runId: request.params.runId,
        newCursor: window.retainedFromSequence - 1,
        derivedFromSequence: latestSequence,
        projection: ProjectionEngine.project(records),
      });
    }
    const page = window.records
      .filter((record) => record.sequence > request.params.afterSequence)
      .slice(0, limit);
    const nextCursor = page.at(-1)?.sequence ?? request.params.afterSequence;
    await waitForPublishedTerminal(
      records,
      this.protocolV2Starts.get(request.params.runId)?.fingerprint,
      this.activeExecutionCompletion,
      page,
    );
    return {
      schemaVersion: 1,
      runId: request.params.runId,
      afterSequence: request.params.afterSequence,
      nextCursor,
      hasMore: nextCursor < window.latestSequence,
      events: page.map(toProtocolV2Event),
    };
  }

  private async queryProtocolV2Projection(request: ProtocolV2QueryRequest): Promise<unknown> {
    const state = this.requireInitialized();
    const records = await state.runStore.read(request.params.runId);
    if (records.length === 0) {
      throw new CoreMindError("unknown_run", `未找到 runId：${request.params.runId}`);
    }
    const projection = await ProjectionEngine.projectTree(state.runStore, request.params.runId);
    await waitForPublishedTerminal(
      projection.records,
      this.protocolV2Starts.get(request.params.runId)?.fingerprint,
      this.activeExecutionCompletion,
    );
    return {
      schemaVersion: 1,
      runId: request.params.runId,
      derivedFromSequence: projection.records.at(-1)!.sequence,
      projection,
    };
  }

  private async handleProtocolV2Checkpoint(request: ProtocolV2CheckpointRequest): Promise<unknown> {
    const state = this.requireInitialized();
    const records = await state.runStore.read(request.params.runId);
    if (records.length === 0) {
      throw new CoreMindError("unknown_run", `未找到 runId：${request.params.runId}`);
    }
    const projection = ProjectionEngine.project(records);
    const manager = new CheckpointManager({
      cwd: state.cwd,
      rootDir: path.join(state.configDir, ".coremind", "checkpoints"),
      runId: request.params.runId,
    });
    const checkpointCwd = await manager.canonicalTargetPath(".");
    if (request.params.action === "list") {
      await Promise.all(projection.checkpoints.map((record) => manager.verifyRecord(record)));
      return {
        schemaVersion: 1,
        action: "list",
        runId: request.params.runId,
        derivedFromSequence: records.at(-1)!.sequence,
        checkpoints: projection.checkpoints.map((record) =>
          publicCheckpoint(record, checkpointCwd),
        ),
      };
    }
    if (request.params.action === "diff") {
      const record = await this.findCheckpoint(
        state.runStore,
        request.params.runId,
        request.params.checkpointId,
      );
      const diff = await inspectCheckpoint(record, state.cwd);
      return {
        schemaVersion: 1,
        action: "diff",
        runId: request.params.runId,
        checkpointId: record.checkpointId,
        checkpointVersion: record.version,
        ...(record.targetPath ? { path: publicPath(checkpointCwd, record.targetPath) } : {}),
        changed: diff.changed,
        ...(record.existed !== undefined
          ? {
              before: {
                existed: record.existed,
                ...(record.beforeSha256 ? { sha256: record.beforeSha256 } : {}),
              },
            }
          : {}),
        current: {
          existed: diff.afterSha256 !== undefined,
          ...(diff.afterSha256 ? { sha256: diff.afterSha256 } : {}),
        },
        reversible: diff.reversible,
        ...(diff.reason !== undefined ? { reason: diff.reason } : {}),
      };
    }
    if (this.running || this.managementOperation)
      throw new CoreMindError("worker_busy", "运行或会话操作期间不能修改 checkpoint");
    if (request.params.action === "create") {
      const params = request.params;
      const checkpointId = createHash("sha256")
        .update(`${params.runId}\0${params.operationId}`)
        .digest("hex")
        .slice(0, 32);
      const existing = projection.checkpoints.find(
        (record) => record.checkpointId === checkpointId,
      );
      if (existing) {
        const targetPath = await manager.canonicalTargetPath(params.path);
        if (
          !existing.targetPath ||
          path.resolve(existing.targetPath) !== path.resolve(targetPath)
        ) {
          throw new CoreMindError(
            "checkpoint_conflict",
            `operationId ${params.operationId} 已绑定不同的 Checkpoint 创建请求`,
          );
        }
        await inspectCheckpoint(existing, state.cwd);
        return {
          schemaVersion: 1,
          action: "create",
          operationId: params.operationId,
          status: "duplicate",
          runId: params.runId,
          checkpoint: publicCheckpoint(existing, checkpointCwd),
        };
      }
      const checkpoint = await manager.capturePath(params.path, {
        checkpointId,
      });
      const journal = new RunStateJournal(params.runId, state.runStore, records.at(-1)!.sequence);
      await journal.appendFact("checkpoint", checkpoint, { durability: "critical" });
      return {
        schemaVersion: 1,
        action: "create",
        operationId: params.operationId,
        status: "applied",
        runId: params.runId,
        checkpoint: publicCheckpoint(checkpoint, checkpointCwd),
      };
    }
    const params = request.params;
    const fingerprint = checkpointRestoreFingerprint(params);
    const attempt = checkpointRestoreAttempt(records, params.runId, params.operationId);
    if (attempt) {
      if (attempt.fingerprint !== fingerprint) {
        throw new CoreMindError(
          "checkpoint_conflict",
          `operationId ${params.operationId} 已绑定不同的 Checkpoint 恢复请求`,
        );
      }
      if (attempt.state === "committed") {
        return {
          schemaVersion: 1,
          action: "restore",
          operationId: params.operationId,
          status: "duplicate",
          runId: params.runId,
          checkpointId: params.checkpointId,
          checkpointVersion: 1,
        };
      }
      throw new CoreMindError(
        "checkpoint_conflict",
        `Checkpoint 恢复 ${params.operationId} 的结果未知，需要人工核验`,
      );
    }
    const checkpoint = await this.findCheckpoint(state.runStore, params.runId, params.checkpointId);
    const journal = new RunStateJournal(params.runId, state.runStore, records.at(-1)!.sequence);
    const started: CheckpointRestoreFact = {
      schemaVersion: 1,
      operationId: params.operationId,
      checkpointId: params.checkpointId,
      fingerprint,
      state: "started",
    };
    await journal.appendFact("checkpoint_restore", started, { durability: "critical" });
    await restoreCheckpoint(checkpoint, state.cwd, params.expectedCurrent);
    await journal.appendFact(
      "checkpoint_restore",
      { ...started, state: "committed" },
      { durability: "critical" },
    );
    return {
      schemaVersion: 1,
      action: "restore",
      operationId: params.operationId,
      status: "applied",
      runId: params.runId,
      checkpointId: params.checkpointId,
      checkpointVersion: 1,
    };
  }

  private async waitForActiveRuntime(runId: string): Promise<WorkerRuntime> {
    for (let attempt = 0; attempt < 5_000; attempt++) {
      const currentRunId = this.activeRunId ?? this.requestedRunId;
      if (!this.running || currentRunId !== runId) {
        throw new CoreMindError("unknown_run", `当前没有运行中的 runId：${runId}`);
      }
      if (this.activeRuntime) return this.activeRuntime;
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    throw new CoreMindError("control_unavailable", `等待 Runtime ${runId} 的 ControlInbox 超时`);
  }

  private async handleProtocolV2Initialize(
    value: unknown,
  ): Promise<ProtocolSuccessResponse | ProtocolErrorResponse> {
    let request: ProtocolV2InitializeRequest;
    try {
      const parsed = parseProtocolV2Request(value);
      if (parsed.method !== "initialize") {
        throw new ProtocolV2ValidationError("v2 initialize 路径收到非 initialize 请求");
      }
      request = parsed;
    } catch (error) {
      return protocolError(rpcIdFrom(value), error);
    }
    try {
      const selectedProtocol = negotiateProtocolV2(request.params.protocolRange);
      const initialized = (await this.initialize(toV1InitializeParams(request.params), true)) as {
        warnings: string[];
      };
      this.selectedProtocol = selectedProtocol;
      this.mcpAuthenticationNegotiated =
        request.params.capabilities?.includes("mcpAuthentication") === true;
      if (request.params.capabilities?.includes("sessionBranches"))
        this.managementCapabilities.add("sessionBranches");
      if (this.options.tasks && request.params.capabilities?.includes("durableTasks"))
        this.managementCapabilities.add("durableTasks");
      return createSuccessResponse(request.id, {
        selectedProtocol,
        runtime: "node",
        warnings: initialized.warnings,
        serverCapabilities: [
          ...PROTOCOL_V2_SERVER_CAPABILITIES.filter(
            (capability) =>
              (capability !== "mcpAuthentication" || this.mcpAuthenticationNegotiated) &&
              (capability !== "toolDiscovery" ||
                request.params.capabilities?.includes("toolDiscovery")) &&
              (!["durableTasks", "sessionBranches"].includes(capability) ||
                this.managementCapabilities.has(capability)),
          ),
          ...defaultChatAgentCapability(this.requireInitialized().config),
        ],
        schemaFingerprint: PROTOCOL_V2_SCHEMA_FINGERPRINT,
        migration: {
          v1Supported: true,
          v1SupportedThrough: "0.4.x",
          earliestRemoval: "0.5.0",
        },
      });
    } catch (error) {
      return protocolError(request.id, error);
    }
  }

  private async dispatch(request: ProtocolRequest): Promise<unknown> {
    if (this.closed && request.method !== "close") {
      throw new CoreMindError("worker_closed", "CoreMind worker 已关闭");
    }
    switch (request.method) {
      case "initialize":
        return this.initialize(request.params);
      case "register_tool":
        return this.registerTool(request.params);
      case "run":
        return this.executeRun(
          request.params.input,
          undefined,
          false,
          undefined,
          request.params.runId,
        );
      case "chat":
        return this.executeRun(
          request.params.message,
          request.params.agent,
          true,
          undefined,
          request.params.runId,
        );
      case "approve":
        return this.resolveApproval(request.params);
      case "tool_result":
        return this.resolveToolCall(request.params);
      case "inspect_run":
        return this.inspectRun(request.params.runId);
      case "resume_run":
        return this.executeRun(request.params.input, undefined, false, request.params.runId);
      case "checkpoint_diff":
        return this.checkpointDiff(request.params.runId, request.params.checkpointId);
      case "checkpoint_restore":
        return this.checkpointRestore(request.params.runId, request.params.checkpointId);
      case "cancel":
        return this.cancel(request.params.runId);
      case "close":
        return this.close();
    }
  }

  private async initialize(
    params: Extract<ProtocolRequest, { method: "initialize" }>["params"],
    protocolV2 = false,
  ): Promise<unknown> {
    if (this.initialized) throw new CoreMindError("already_initialized", "worker 已初始化");
    let rawConfig: unknown;
    let configDir: string;
    if (params.configPath) {
      const configPath = path.resolve(params.configPath);
      rawConfig = await loadConfigFile(configPath);
      configDir = params.configDir ? path.resolve(params.configDir) : path.dirname(configPath);
    } else {
      rawConfig = params.config;
      configDir = path.resolve(params.configDir ?? process.cwd());
    }
    const { config, warnings } = parseAndValidate(rawConfig);
    if (!protocolV2 && config.loop?.verify.mode === "host") {
      throw new CoreMindError(
        "protocol_capability_missing",
        "宿主验收需要 Protocol v2；v1 不支持 verification 控制",
      );
    }
    enforceExecutionSecurity(config);
    if (
      Object.values(config.agents).some((agent) =>
        (agent.tools?.length ? agent.tools : config.tools)?.some(
          (tool) => tool.exposure === "deferred",
        ),
      ) &&
      !params.capabilities?.includes("toolDiscovery")
    ) {
      if (!protocolV2) throw new ToolDiscoveryCapabilityChallenge();
      throw new CoreMindError("protocol_capability_missing", "工具发现需要协商 toolDiscovery 能力");
    }
    await buildProviderRuntime(
      config.provider ?? { id: "deepseek" },
      process.env,
      this.options.secretResolver,
    );
    if (
      Object.values(config.mcp?.servers ?? {}).some(
        (server) => server.transport === "streamable-http" && server.oauth,
      )
    ) {
      const authentication = await createMcpAuthentication({ config });
      if (this.closed) {
        await authentication.close();
        throw new CoreMindError("worker_closed", "worker 已关闭");
      }
      this.mcpAuthentication = authentication;
    }
    this.initialized = {
      config,
      configDir,
      cwd: path.resolve(params.cwd ?? configDir),
      sessionId: params.sessionId,
      trustProjectCode: params.trustProjectCode === true,
      runStore:
        this.options.runStoreFactory?.(path.join(configDir, ".coremind", "runs")) ??
        new FileRunStore(path.join(configDir, ".coremind", "runs")),
    };
    return {
      protocolVersion: PROTOCOL_VERSION,
      runtime: "node",
      warnings,
      migration: {
        recommendedProtocol: "2.0",
        v1SupportedThrough: "0.4.x",
        earliestRemoval: "0.5.0",
      },
      capabilities: [
        "run",
        "chat",
        "events",
        "approval",
        "cancel",
        "pythonTools",
        "scopedToolResults",
        "runState",
        "checkpoint",
        "inspectRun",
        "resumeRun",
        "checkpointDiff",
        "checkpointRestore",
        "loop",
        "runSnapshot",
        "projectCodeTrust",
        "localObservability",
        "telemetryProjection",
        ...defaultChatAgentCapability(config),
        ...(params.capabilities?.includes("toolDiscovery") ? ["toolDiscovery"] : []),
      ],
    };
  }

  private registerTool(
    params: Extract<ProtocolRequest, { method: "register_tool" }>["params"],
  ): unknown {
    this.requireInitialized();
    if (this.running || this.managementOperation)
      throw new CoreMindError("worker_busy", "运行或会话操作期间不能注册工具");
    if (
      params.parameters === null ||
      typeof params.parameters !== "object" ||
      (params.parameters as { type?: unknown }).type !== "object"
    ) {
      throw new CoreMindError(
        "invalid_tool",
        `工具 ${params.name} 的 parameters.type 必须为 object`,
      );
    }
    if (this.toolSpecs.has(params.name)) {
      throw new CoreMindError("duplicate_tool", `工具 ${params.name} 已注册`);
    }
    this.toolSpecs.set(params.name, params);
    return { registered: params.name };
  }

  private registerProtocolV2Tool(request: ProtocolV2ToolRegisterRequest): unknown {
    this.requireInitialized();
    if (this.running || this.managementOperation)
      throw new CoreMindError("worker_busy", "运行或会话操作期间不能注册工具");
    const params = request.params;
    const definitionFingerprint = protocolV2ToolDefinitionFingerprint(params);
    const existing = this.protocolV2ToolRegistrations.get(params.registrationId);
    if (existing) {
      return {
        schemaVersion: 1,
        registrationId: params.registrationId,
        toolId: params.toolId,
        definitionFingerprint,
        status: existing.definitionFingerprint === definitionFingerprint ? "duplicate" : "conflict",
      };
    }
    const identityConflict = [...this.protocolV2ToolRegistrations.values()].some(
      (spec) => spec.name === params.name || spec.toolId === params.toolId,
    );
    if (identityConflict || this.toolSpecs.has(params.name)) {
      return {
        schemaVersion: 1,
        registrationId: params.registrationId,
        toolId: params.toolId,
        definitionFingerprint,
        status: "conflict",
      };
    }
    const spec: RegisteredToolSpec = {
      name: params.name,
      ...(params.label ? { label: params.label } : {}),
      description: params.description,
      parameters: params.parameters,
      effect: params.effect,
      capability: params.capability,
      registrationId: params.registrationId,
      toolId: params.toolId,
      definitionFingerprint,
    };
    defineTool({
      ...spec,
      parameters: spec.parameters as CoreMindToolDefinition["parameters"],
      execute: async () => undefined,
    });
    this.toolSpecs.set(params.name, spec);
    this.protocolV2ToolRegistrations.set(params.registrationId, spec);
    return {
      schemaVersion: 1,
      registrationId: params.registrationId,
      toolId: params.toolId,
      definitionFingerprint,
      status: "registered",
    };
  }

  private async executeRun(
    input: string | undefined,
    agent?: string,
    persistentChat = false,
    resumeRunId?: string,
    requestedRunId?: string,
    protocolStart?: ProtocolStartIdentity,
  ): Promise<unknown> {
    const state = this.requireInitialized();
    if (this.running || this.managementOperation)
      throw new CoreMindError("worker_busy", "同一 worker 同时只允许一个运行或会话操作");
    const runId = requestedRunId ?? resumeRunId;
    if (runId) this.pausedControlInboxes.delete(runId);
    this.running = true;
    const previousExecutionQuiescent = this.lastExecutionQuiescent;
    this.lastExecutionQuiescent = false;
    this.activeExecutionCompletion = new Promise<void>((resolve) => {
      this.resolveActiveExecution = resolve;
    });
    this.activeController = new AbortController();
    this.activeRunId = undefined;
    // 预生成 runId（D-1）：首事件前 cancel 用该值寻址；未提供时保持 0.3.0 行为
    this.requestedRunId = requestedRunId;
    try {
      const baseConfig = agent
        ? { ...state.config, defaultAgent: agent, workflow: undefined }
        : state.config;
      const config = persistentChat
        ? persistentSessionConfig(baseConfig, state.configDir)
        : baseConfig;
      if (!state.trustProjectCode) {
        await prepareProjectCodeImports(
          config,
          state.configDir,
          () => {
            // 入口读取已全部关闭，明确拒绝尚未调用工厂；保留此前执行资源的状态。
            this.lastExecutionQuiescent = previousExecutionQuiescent;
            return false;
          },
          this.activeController.signal,
        );
      }
      const runtime = await this.runtimeFactory({
        config,
        configDir: state.configDir,
        ...(state.trustProjectCode ? { approveProjectCode: () => true } : {}),
        cwd: state.cwd,
        secretResolver: this.options.secretResolver,
        ...(this.mcpAuthentication ? { mcpAuthentication: this.mcpAuthentication } : {}),
        sessionId: persistentChat ? (state.sessionId ?? "python-default") : state.sessionId,
        initialPrompt: input,
        signal: this.activeController.signal,
        runStore: state.runStore,
        resumeRunId,
        runId: requestedRunId,
        protocolStart,
        ...(this.selectedProtocol === "2.0"
          ? {
              onVerification: (request: ProtocolV2VerificationRequestNotification["params"]) => {
                this.send({
                  jsonrpc: "2.0",
                  protocolVersion: "2.0",
                  method: "verification_request",
                  params: request,
                });
              },
            }
          : {}),
        toolDefinitions: this.createPythonToolDefinitions(),
        approveTool: async (request) => {
          const decision = new Promise<"allow" | "deny">((resolve) => {
            this.pendingApprovals.set(request.approvalId, { runId: request.runId, resolve });
          });
          await this.activeRuntime?.applyPendingControls?.();
          return decision;
        },
        trace: (entry) => {
          this.activeRunId = entry.runId;
          this.send(
            createEventNotification({
              runId: entry.runId,
              sequence: entry.sequence,
              timestamp: entry.timestamp,
              event: { eventId: entry.eventId, ...entry.event },
            }),
          );
        },
        applyControl: (command) => this.applyWorkerControl(command),
      });
      this.activeRuntime = runtime;
      const result = await runtime.run();
      this.lastExecutionQuiescent =
        result.childRuns === undefined ||
        (result.childRuns.activeDescendants === 0 &&
          result.childRuns.nodes.every((node) => node.status === "joined"));
      return serializeRunResult(result);
    } catch (error) {
      if (protocolStart && runId) {
        try {
          const failedRecords = await state.runStore.read(runId);
          if (failedRecords.at(-1)?.kind !== "finish") {
            const classification = classifyExecutionError(error);
            const journal = new RunStateJournal(
              runId,
              state.runStore,
              failedRecords.at(-1)?.sequence ?? 0,
            );
            journal.finish({
              outcome: {
                status: ERROR_CODES[classification.code].runStatus,
                finishReason: classification.code,
                error: {
                  code: classification.code,
                  message: classification.message,
                  ...(classification.audit ? { audit: classification.audit } : {}),
                },
              },
            });
            await journal.flush("critical");
          }
        } catch {
          process.stderr.write(
            `CoreMind run_state_failed: 已接受运行 ${runId} 的失败结果无法持久化\n`,
          );
        }
      }
      throw error;
    } finally {
      const completedRunId = this.activeRunId ?? this.requestedRunId;
      for (const [callId, pending] of this.pendingToolCalls) {
        if (pending.python && pending.python.runId === completedRunId) {
          this.pendingToolCalls.delete(callId);
          pending.cleanup?.();
          this.unsettledPythonCalls.set(callId, pending.python);
          pending.reject(
            new CoreMindError("run_already_finished", "运行已结束，Python 工具仍未返回"),
          );
          continue;
        }
        if (!pending.protocolV2 || pending.protocolV2.runId !== completedRunId) continue;
        this.pendingToolCalls.delete(callId);
        pending.cleanup?.();
        this.closedProtocolV2ToolCalls.set(
          protocolV2CallKey(pending.protocolV2.runId, callId),
          pending.protocolV2,
        );
        pending.reject(
          new CoreMindError("run_already_finished", `运行结束前工具调用 ${callId} 未返回`),
        );
      }
      if (completedRunId) {
        this.protocolV2Starts.delete(completedRunId);
        for (const [key, call] of this.closedProtocolV2ToolCalls) {
          if (call.runId === completedRunId) this.closedProtocolV2ToolCalls.delete(key);
        }
        for (const [resultId, result] of this.settledProtocolV2ToolResults) {
          if (result.runId === completedRunId) this.settledProtocolV2ToolResults.delete(resultId);
        }
      }
      this.running = false;
      this.activeController = undefined;
      this.activeRuntime = undefined;
      this.activeRunId = undefined;
      this.requestedRunId = undefined;
      for (const approval of this.pendingApprovals.values()) approval.resolve("deny");
      this.pendingApprovals.clear();
      this.resolveActiveExecution?.();
      this.resolveActiveExecution = undefined;
      this.activeExecutionCompletion = undefined;
    }
  }

  private createPythonToolDefinitions(): CoreMindToolDefinition[] {
    return [...this.toolSpecs.values()].map((spec) => ({
      name: spec.name,
      label: spec.label,
      description: spec.description,
      parameters: spec.parameters as CoreMindToolDefinition["parameters"],
      effect: spec.effect,
      ...(spec.capability ? { capability: spec.capability } : {}),
      execute: (args, context) =>
        spec.registrationId && spec.toolId
          ? this.invokeProtocolV2Tool(spec, context.callId, args, context.signal)
          : this.invokePythonTool(spec.name, context.callId, args, context.signal),
    }));
  }

  private invokeProtocolV2Tool(
    spec: RegisteredToolSpec,
    callId: string,
    args: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const runId = this.activeRunId ?? this.requestedRunId;
    const registrationId = spec.registrationId;
    const toolId = spec.toolId;
    if (!runId || !registrationId || !toolId) {
      throw new CoreMindError("run_state_failed", "v2 工具调用缺少稳定身份");
    }
    if (
      this.pendingToolCalls.has(callId) ||
      this.closedProtocolV2ToolCalls.has(protocolV2CallKey(runId, callId))
    ) {
      throw new CoreMindError("duplicate_tool_call", `重复的 v2 工具 callId：${callId}`);
    }
    return new Promise((resolve, reject) => {
      const close = () => {
        const pending = this.pendingToolCalls.get(callId);
        if (!pending?.protocolV2) return;
        this.pendingToolCalls.delete(callId);
        pending.cleanup?.();
        this.closedProtocolV2ToolCalls.set(
          protocolV2CallKey(pending.protocolV2.runId, callId),
          pending.protocolV2,
        );
        this.send({
          jsonrpc: "2.0",
          protocolVersion: "2.0",
          method: "tool_cancel",
          params: {
            schemaVersion: 1,
            ...pending.protocolV2,
            callId,
            reason: "aborted",
          },
        });
        reject(new CoreMindError("aborted", `工具调用 ${callId} 已中止`));
      };
      const cleanup = () => signal?.removeEventListener("abort", close);
      this.pendingToolCalls.set(callId, {
        resolve,
        reject,
        protocolV2: { runId, registrationId, toolId },
        cleanup,
      });
      if (signal?.aborted) {
        close();
        return;
      }
      signal?.addEventListener("abort", close, { once: true });
      this.send({
        jsonrpc: "2.0",
        protocolVersion: "2.0",
        method: "tool_call",
        params: {
          schemaVersion: 1,
          runId,
          callId,
          registrationId,
          toolId,
          name: spec.name,
          argumentsFingerprint: `sha256:${sha256Canonical(args)}`,
          args,
        },
      });
    });
  }

  private invokePythonTool(
    tool: string,
    callId: string,
    args: unknown,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const runId = this.activeRunId;
    if (!runId) {
      throw new CoreMindError("run_state_failed", "Python 工具调用前尚未建立 runId");
    }
    if (
      [...this.pendingToolCalls.values()].some(
        (pending) => pending.python?.runId === runId && pending.python.callId === callId,
      ) ||
      this.unsettledPythonCalls.has(JSON.stringify([runId, callId]))
    ) {
      throw new CoreMindError("duplicate_tool_call", `重复的 Python 工具 callId：${callId}`);
    }
    const callKey = JSON.stringify([runId, callId]);
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new CoreMindError("aborted", "Python 工具在发送前已取消"));
        return;
      }
      const cancel = () => {
        this.pendingToolCalls.delete(callKey);
        this.unsettledPythonCalls.set(callKey, { runId, callId });
        cleanup();
        reject(new CoreMindError("aborted", "Python 工具等待已取消，外部执行尚未确认结束"));
      };
      const cleanup = () => signal?.removeEventListener("abort", cancel);
      this.pendingToolCalls.set(callKey, {
        resolve,
        reject,
        cleanup,
        python: { runId, callId },
      });
      signal?.addEventListener("abort", cancel, { once: true });
      this.send(createPythonToolCallNotification({ runId, callId, tool, args }));
    });
  }

  private resolveToolCall(
    params: Extract<ProtocolRequest, { method: "tool_result" }>["params"],
  ): unknown {
    const candidates = [
      ...[...this.pendingToolCalls].flatMap(([key, pending]) =>
        pending.python ? [[key, pending.python] as const] : [],
      ),
      ...this.unsettledPythonCalls,
    ].filter(
      ([, identity]) =>
        identity.callId === params.callId &&
        (params.runId === undefined || identity.runId === params.runId),
    );
    if (candidates.length !== 1)
      throw new CoreMindError("unknown_tool_call", "工具结果缺少唯一 Run/Call 身份");
    const key = candidates[0]![0];
    if (this.unsettledPythonCalls.delete(key)) return { accepted: true };
    const pending = this.pendingToolCalls.get(key);
    if (!pending) throw new CoreMindError("unknown_tool_call", `未知工具调用：${params.callId}`);
    this.pendingToolCalls.delete(key);
    pending.cleanup?.();
    if (params.error !== undefined) {
      pending.reject(new CoreMindError("python_tool_failed", params.error));
    } else {
      pending.resolve(params.result);
    }
    return { accepted: true };
  }

  private async resolveProtocolV2ToolCall(
    params: ProtocolV2ToolResultRequest["params"],
  ): Promise<unknown> {
    const fingerprint = sha256Canonical(params);
    const settled = this.settledProtocolV2ToolResults.get(params.resultId);
    if (settled) {
      if (settled.runId === params.runId && settled.requestFingerprint === fingerprint) {
        await settled.persisted;
      }
      return protocolV2ToolResultReceipt(
        params,
        settled.runId === params.runId && settled.requestFingerprint === fingerprint
          ? "duplicate"
          : "conflict",
      );
    }
    const pending = this.pendingToolCalls.get(params.callId);
    if (!pending?.protocolV2) {
      const closed = this.closedProtocolV2ToolCalls.get(
        protocolV2CallKey(params.runId, params.callId),
      );
      if (closed?.runId === params.runId && closed.registrationId === params.registrationId) {
        await closed.persisted;
        return protocolV2ToolResultReceipt(params, "conflict");
      }
      return protocolV2ToolResultReceipt(
        params,
        await this.classifyPersistedProtocolV2ToolCall(params, fingerprint),
      );
    }
    if (
      pending.protocolV2.runId !== params.runId ||
      pending.protocolV2.registrationId !== params.registrationId
    ) {
      return protocolV2ToolResultReceipt(params, "conflict");
    }
    const fact: ProtocolToolResultFact = {
      schemaVersion: 1,
      resultId: params.resultId,
      runId: params.runId,
      callId: params.callId,
      registrationId: params.registrationId,
      requestFingerprint: fingerprint,
    };
    const persisted = this.persistProtocolV2ToolResultFact(fact);
    this.pendingToolCalls.delete(params.callId);
    pending.cleanup?.();
    this.closedProtocolV2ToolCalls.set(protocolV2CallKey(pending.protocolV2.runId, params.callId), {
      ...pending.protocolV2,
      resultId: params.resultId,
      requestFingerprint: fingerprint,
      persisted,
    });
    this.settledProtocolV2ToolResults.set(params.resultId, {
      runId: params.runId,
      requestFingerprint: fingerprint,
      persisted,
    });
    if (params.error !== undefined) {
      pending.reject(new CoreMindError("python_tool_failed", params.error));
    } else {
      pending.resolve(params.result);
    }
    await persisted;
    return protocolV2ToolResultReceipt(params, "accepted");
  }

  private async classifyPersistedProtocolV2ToolCall(
    params: ProtocolV2ToolResultRequest["params"],
    requestFingerprint: string,
  ): Promise<"duplicate" | "unknown" | "late" | "conflict"> {
    const state = this.requireInitialized();
    const records = await state.runStore.read(params.runId);
    if (records.length === 0) return "unknown";
    const events = records.flatMap((record) => {
      const trace = record.kind === "event" ? asRecord(record.payload) : undefined;
      const event = trace ? asRecord(trace.event) : undefined;
      return event ? [event] : [];
    });
    const knownCall = events.find(
      (event) => event.type === "tool_call" && event.callId === params.callId,
    );
    if (!knownCall) return "unknown";
    const registered = this.protocolV2ToolRegistrations.get(params.registrationId);
    if (!registered) return "unknown";
    const persistedRegistrations = persistedProtocolV2Start(records)?.toolRegistrations;
    if (!Array.isArray(persistedRegistrations)) return "unknown";
    const persistedRegistration = persistedRegistrations.find(
      (registration) => registration.registrationId === params.registrationId,
    );
    if (
      !persistedRegistration ||
      persistedRegistration.name !== knownCall.tool ||
      registered.name !== persistedRegistration.name ||
      registered.toolId !== persistedRegistration.toolId ||
      registered.definitionFingerprint !== persistedRegistration.definitionFingerprint
    ) {
      return "conflict";
    }
    const persistedResult = persistedProtocolV2ToolResultStatus(
      records,
      params,
      requestFingerprint,
    );
    if (persistedResult) return persistedResult;
    const receipt = [...events]
      .reverse()
      .find(
        (event) =>
          event.type === "effect_receipt" && event.idempotencyKey === knownCall.idempotencyKey,
      );
    if (receipt?.status === "committed" || receipt?.status === "unknown") return "late";
    const status = ProjectionEngine.project(records).status;
    return status === "interrupted" ? "unknown" : "late";
  }

  private persistProtocolV2ToolResultFact(fact: ProtocolToolResultFact): Promise<void> {
    const runtime = this.activeRuntime;
    if (!runtime) {
      throw new CoreMindError("run_state_failed", "Protocol v2 工具结果没有活动 Runtime");
    }
    if (runtime instanceof CoreMindRuntime) {
      return prepareProtocolToolResultFact(runtime, fact);
    }
    const persist = (
      runtime as WorkerRuntime & {
        persistProtocolToolResultFact?: (value: ProtocolToolResultFact) => Promise<void>;
      }
    ).persistProtocolToolResultFact;
    if (!persist) {
      throw new CoreMindError("run_state_failed", "自定义 Runtime 未实现工具结果 Fact 持久化");
    }
    return persist(fact);
  }

  private resolveApproval(
    params: Extract<ProtocolRequest, { method: "approve" }>["params"],
  ): unknown {
    const pending = this.pendingApprovals.get(params.approvalId);
    if (!pending || pending.runId !== params.runId) {
      throw new CoreMindError("unknown_approval", `未知审批：${params.approvalId}`);
    }
    this.pendingApprovals.delete(params.approvalId);
    pending.resolve(params.decision);
    return { accepted: true };
  }

  private async applyWorkerControl(command: RunControlCommand): Promise<ControlApplyResult> {
    const currentRunId = this.activeRunId ?? this.requestedRunId;
    if (!this.running || currentRunId !== command.runId) {
      return { status: "rejected", reason: `当前没有运行中的 runId：${command.runId}` };
    }
    if (command.type === "cancel") {
      if (!this.activeController) {
        return { status: "rejected", reason: `运行 ${command.runId} 没有可取消的控制器` };
      }
      return {
        status: "applied",
        afterDurable: () => this.activeController?.abort(),
      };
    }
    if (command.type === "approval") {
      const pending = this.pendingApprovals.get(command.approvalId);
      if (!pending || pending.runId !== command.runId) return "accepted";
      return {
        status: "applied",
        afterDurable: () => {
          this.pendingApprovals.delete(command.approvalId);
          pending.resolve(command.decision);
        },
      };
    }
    return { status: "rejected", reason: `${command.type} 必须由 Runtime agent queue 应用` };
  }

  private async inspectRun(runId: string): Promise<unknown> {
    const state = this.requireInitialized();
    const records = await state.runStore.read(runId);
    if (records.length === 0) throw new CoreMindError("unknown_run", `未找到 runId：${runId}`);
    return ProjectionEngine.project(records);
  }

  private async checkpointDiff(runId: string, checkpointId: string): Promise<unknown> {
    const state = this.requireInitialized();
    const record = await this.findCheckpoint(state.runStore, runId, checkpointId);
    return inspectCheckpoint(record, state.cwd);
  }

  private async checkpointRestore(runId: string, checkpointId: string): Promise<unknown> {
    if (this.running) throw new CoreMindError("worker_busy", "运行期间不能恢复 checkpoint");
    const state = this.requireInitialized();
    const record = await this.findCheckpoint(state.runStore, runId, checkpointId);
    await restoreCheckpoint(record, state.cwd);
    return { restored: true, runId, checkpointId };
  }

  private async findCheckpoint(
    store: FileRunStore,
    runId: string,
    checkpointId: string,
  ): Promise<CheckpointRecord> {
    const records = await store.read(runId);
    const checkpoint = ProjectionEngine.project(records).checkpoints.find(
      (record) => record.checkpointId === checkpointId,
    );
    if (!checkpoint) {
      throw new CoreMindError(
        "checkpoint_not_found",
        `运行 ${runId} 没有 checkpoint：${checkpointId}`,
      );
    }
    return checkpoint;
  }

  private cancel(runId: string): unknown {
    // 首事件前：用请求预生成的 runId 寻址（D-1）；首事件后：用 activeRunId
    const current = this.activeRunId ?? this.requestedRunId;
    if (!this.running || current !== runId || !this.activeController) {
      throw new CoreMindError("unknown_run", `当前没有运行中的 runId：${runId}`);
    }
    this.activeController.abort();
    return { cancelled: true };
  }

  private close(): Promise<{ closed: true; quiescent: boolean }> {
    return this.shutdown();
  }

  /** 停止接收新请求，并等待在飞 Runtime/Environment 完成自己的 finally 清理。 */
  async shutdown(timeoutMs = 5_000): Promise<{ closed: true; quiescent: boolean }> {
    this.closed = true;
    this.managementController?.abort();
    const tasksClosed = this.taskSession
      ? this.taskSession
          .then((tasks) => tasks.close())
          .then(
            () => true,
            () => false,
          )
      : Promise.resolve(true);
    for (const transaction of this.mcpAuthTransactions.values()) transaction.controller.abort();
    const authenticationClosed = Promise.resolve()
      .then(() => this.mcpAuthentication?.close())
      .then(
        () => true,
        () => false,
      );
    this.activeController?.abort();
    for (const approval of this.pendingApprovals.values()) approval.resolve("deny");
    for (const [callId, pending] of this.pendingToolCalls) {
      if (pending.python) this.unsettledPythonCalls.set(callId, pending.python);
      pending.cleanup?.();
      pending.reject(new CoreMindError("worker_closed", "worker 已关闭"));
    }
    this.pendingApprovals.clear();
    this.pendingToolCalls.clear();
    const active = Promise.all([...this.protocolV2RunTransitions.values()]).then(async () => {
      this.activeController?.abort();
      await this.activeExecutionCompletion;
      await this.managementOperation?.catch(() => undefined);
      await Promise.allSettled(
        [...this.mcpAuthTransactions.values()].map((transaction) => transaction.promise),
      );
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const quiescent = await Promise.race([
        active.then(
          async () =>
            (await authenticationClosed) &&
            (await tasksClosed) &&
            this.lastExecutionQuiescent &&
            this.unsettledPythonCalls.size === 0,
        ),
        new Promise<false>((resolve) => {
          timer = setTimeout(() => resolve(false), timeoutMs);
        }),
      ]);
      return { closed: true, quiescent };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private requireInitialized(): InitializedState {
    if (!this.initialized) throw new CoreMindError("not_initialized", "请先调用 initialize");
    return this.initialized;
  }
}

function defaultChatAgentCapability(config: CoreMindConfig): string[] {
  const agent = config.defaultAgent ?? Object.keys(config.agents)[0];
  return agent?.trim() && Object.hasOwn(config.agents, agent) ? [`defaultChatAgent:${agent}`] : [];
}

function persistentSessionConfig(config: CoreMindConfig, configDir: string): CoreMindConfig {
  return {
    ...config,
    session: {
      enabled: true,
      dir: config.session?.dir ?? path.join(configDir, ".coremind", "sessions"),
      compact: config.session?.compact ?? false,
    },
  };
}

function serializeRunResult(result: RunResult): unknown {
  return {
    ...result,
    snapshot: parseRunSnapshot(result.snapshot),
    outputs: Object.fromEntries(result.outputs),
    messages: Object.fromEntries(result.messages),
  };
}

function rpcIdFrom(value: unknown): string | number {
  if (value !== null && typeof value === "object") {
    const id = (value as { id?: unknown }).id;
    if (typeof id === "string" || typeof id === "number") return id;
  }
  return "invalid";
}

function protocolError(id: string | number, error: unknown): ProtocolErrorResponse {
  if (error instanceof ToolDiscoveryCapabilityChallenge) {
    return createErrorResponse(id, -32_000, error.message, "protocol_capability_missing", {
      schemaVersion: 1,
      requiredCapabilities: ["toolDiscovery"],
      retryInitialize: true,
    });
  }
  if (error instanceof ProtocolCursorExpiredError) {
    return createErrorResponse(id, -32_000, error.message, "cursor_expired", {
      recovery: error.recovery,
    });
  }
  if (error instanceof ProtocolValidationError) {
    return createErrorResponse(id, -32_600, error.message, "protocol_validation_failed");
  }
  if (error instanceof ProtocolV2ValidationError) {
    return createErrorResponse(id, -32_600, error.message, "protocol_validation_failed");
  }
  if (error instanceof ProtocolV2NegotiationError) {
    return createErrorResponse(id, -32_601, error.message, error.code);
  }
  const classification = classifyExecutionError(error);
  return createErrorResponse(
    id,
    -32_000,
    classification.message,
    classification.code,
    classification.audit ? { audit: classification.audit } : undefined,
  );
}

class ToolDiscoveryCapabilityChallenge extends CoreMindError {
  constructor() {
    super("protocol_capability_missing", "工具发现需要协商 toolDiscovery 能力");
  }
}

class ProtocolCursorExpiredError extends CoreMindError {
  constructor(
    readonly recovery: {
      runId: string;
      newCursor: number;
      derivedFromSequence: number;
      projection: unknown;
    },
  ) {
    super("cursor_expired", `事件 cursor 已过期；最早可恢复 cursor 为 ${recovery.newCursor}`);
  }
}

function validateProtocolEventWindow(window: ProtocolEventWindow, latestSequence: number): void {
  if (
    !Number.isInteger(window.retainedFromSequence) ||
    window.retainedFromSequence < 1 ||
    !Number.isInteger(window.latestSequence) ||
    window.latestSequence !== latestSequence ||
    window.records.some(
      (record) =>
        record.sequence < window.retainedFromSequence || record.sequence > window.latestSequence,
    )
  ) {
    throw new CoreMindError("run_state_corrupt", "事件保留窗口与权威 Run Facts 不一致");
  }
}

function isProtocolV2Initialize(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  const request = value as { method?: unknown; params?: unknown };
  if (
    request.method !== "initialize" ||
    request.params === null ||
    typeof request.params !== "object"
  ) {
    return false;
  }
  return "protocolRange" in request.params;
}

function isProtocolV2Envelope(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    (value as { protocolVersion?: unknown }).protocolVersion === "2.0"
  );
}

function toV1InitializeParams(
  params: ProtocolV2InitializeRequest["params"],
): Extract<ProtocolRequest, { method: "initialize" }>["params"] {
  return {
    protocolVersion: PROTOCOL_VERSION,
    ...(params.config !== undefined
      ? { config: params.config }
      : { configPath: params.configPath! }),
    ...(params.configDir !== undefined ? { configDir: params.configDir } : {}),
    ...(params.cwd !== undefined ? { cwd: params.cwd } : {}),
    ...(params.sessionId !== undefined ? { sessionId: params.sessionId } : {}),
    ...(params.trustProjectCode !== undefined ? { trustProjectCode: params.trustProjectCode } : {}),
    ...(params.capabilities?.includes("toolDiscovery") ? { capabilities: ["toolDiscovery"] } : {}),
  };
}

function protocolV2StartFingerprint(request: ProtocolV2StartRequest): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        method: request.method,
        params: request.params,
      }),
    )
    .digest("hex");
}

function checkpointRestoreFingerprint(
  params: Extract<ProtocolV2CheckpointRequest["params"], { action: "restore" }>,
): string {
  return sha256Canonical({
    runId: params.runId,
    checkpointId: params.checkpointId,
    checkpointVersion: params.checkpointVersion,
    expectedCurrent: params.expectedCurrent,
  });
}

function protocolV2ToolDefinitionFingerprint(
  params: ProtocolV2ToolRegisterRequest["params"],
): string {
  return `sha256:${sha256Canonical({
    definitionVersion: params.definitionVersion,
    toolId: params.toolId,
    name: params.name,
    label: params.label,
    description: params.description,
    parameters: params.parameters,
    effect: params.effect,
    capability: params.capability,
  })}`;
}

function persistedProtocolV2ToolResultStatus(
  records: readonly RunStateRecord[],
  params: ProtocolV2ToolResultRequest["params"],
  requestFingerprint: string,
): "duplicate" | "conflict" | undefined {
  for (const record of records) {
    if (record.kind !== "event") continue;
    const payload = asRecord(record.payload);
    const fact = payload ? asRecord(payload.protocolToolResult) : undefined;
    if (!fact) continue;
    const event = payload ? asRecord(payload.event) : undefined;
    if (
      fact.schemaVersion !== 1 ||
      fact.runId !== record.runId ||
      typeof fact.resultId !== "string" ||
      fact.resultId.length === 0 ||
      typeof fact.callId !== "string" ||
      fact.callId.length === 0 ||
      typeof fact.registrationId !== "string" ||
      fact.registrationId.length === 0 ||
      typeof fact.requestFingerprint !== "string" ||
      !/^[0-9a-f]{64}$/u.test(fact.requestFingerprint) ||
      event?.type !== "tool_result" ||
      event.callId !== fact.callId
    ) {
      throw new CoreMindError("run_state_corrupt", "RunState 包含非法 Protocol v2 工具结果 Fact");
    }
    if (fact.resultId === params.resultId) {
      return fact.requestFingerprint === requestFingerprint ? "duplicate" : "conflict";
    }
    if (fact.callId === params.callId && fact.registrationId === params.registrationId) {
      return "conflict";
    }
  }
  return undefined;
}

function protocolV2ToolResultReceipt(
  params: ProtocolV2ToolResultRequest["params"],
  status: "accepted" | "duplicate" | "conflict" | "unknown" | "late",
): unknown {
  return {
    schemaVersion: 1,
    resultId: params.resultId,
    runId: params.runId,
    callId: params.callId,
    registrationId: params.registrationId,
    status,
  };
}

function protocolV2CallKey(runId: string, callId: string): string {
  return `${runId}\0${callId}`;
}

function sha256Canonical(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("hex");
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
    .join(",")}}`;
}

function publicCheckpoint(record: CheckpointRecord, cwd: string): unknown {
  return {
    checkpointVersion: record.version,
    checkpointId: record.checkpointId,
    runId: record.runId,
    ...(record.operationId ? { operationId: record.operationId } : {}),
    createdAt: record.timestamp,
    reversible: record.reversible,
    ...(record.targetPath ? { path: publicPath(cwd, record.targetPath) } : {}),
    ...(record.existed !== undefined
      ? {
          before: {
            existed: record.existed,
            ...(record.beforeSha256 ? { sha256: record.beforeSha256 } : {}),
          },
        }
      : {}),
    ...(record.afterExisted !== undefined
      ? {
          after: {
            existed: record.afterExisted,
            ...(record.afterSha256 ? { sha256: record.afterSha256 } : {}),
          },
        }
      : {}),
    ...(record.reason !== undefined ? { reason: record.reason } : {}),
  };
}

function publicPath(cwd: string, targetPath: string): string {
  const relative = path.relative(path.resolve(cwd), path.resolve(targetPath));
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new CoreMindError("checkpoint_corrupt", "Checkpoint 目标路径超出工作区");
  }
  return (relative || path.basename(targetPath)).split(path.sep).join("/");
}

function protocolV2RunHandle(runId: string, acceptedAt: string): ProtocolV2RunHandle {
  return {
    runId,
    acceptedAt,
    initialCursor: 0,
    selectedProtocol: "2.0",
    availableControls: [...PROTOCOL_V2_AVAILABLE_CONTROLS],
  };
}

async function waitForPublishedTerminal(
  records: RunStateRecord[],
  activeFingerprint: string | undefined,
  completion: Promise<void> | undefined,
  publishedRecords = records,
): Promise<void> {
  if (
    !completion ||
    !activeFingerprint ||
    persistedProtocolV2Start(records)?.fingerprint !== activeFingerprint
  ) {
    return;
  }
  // 仅交付当前执行的终态时等待旧 owner，历史暂停和早期分页不阻塞新执行。
  for (let index = records.length - 1; index >= 0; index--) {
    const record = records[index]!;
    if (record.kind === "resume" || record.kind === "admission") return;
    if (record.kind === "pause" || record.kind === "finish") {
      if (publishedRecords.some((published) => published.sequence === record.sequence)) {
        await completion;
      }
      return;
    }
  }
}

function persistedProtocolV2Start(records: RunStateRecord[]): ProtocolStartIdentity | undefined {
  for (let index = records.length - 1; index >= 0; index--) {
    const record = records[index]!;
    if (record.kind !== "start" && record.kind !== "resume" && record.kind !== "admission")
      continue;
    const payload = asRecord(record.payload);
    const identity = payload ? asRecord(payload.protocolStart) : undefined;
    if (
      identity?.protocolVersion === "2.0" &&
      (identity.method === "run" || identity.method === "chat" || identity.method === "resume") &&
      typeof identity.fingerprint === "string" &&
      identity.fingerprint.length > 0 &&
      typeof identity.acceptedAt === "string" &&
      identity.acceptedAt.length > 0
    ) {
      return identity as unknown as ProtocolStartIdentity;
    }
  }
  return undefined;
}

function toProtocolV2Event(record: RunStateRecord): unknown {
  const trace = record.kind === "event" ? asRecord(record.payload) : undefined;
  const event = trace ? asRecord(trace.event) : undefined;
  const payload = event ?? stripPrivateSkillPayload(record.kind, record.payload);
  const identity = event ?? asRecord(record.payload);
  return {
    protocolVersion: "2.0" as const,
    eventType: event && typeof event.type === "string" ? event.type : `fact.${record.kind}`,
    eventSchemaVersion: 1 as const,
    runId: record.runId,
    sequence: record.sequence,
    eventId:
      record.eventId ??
      (trace && typeof trace.eventId === "string"
        ? trace.eventId
        : `legacy:${record.runId}:${record.sequence}`),
    timestamp: record.timestamp,
    ...eventIdentity(identity),
    payload: structuredClone(payload),
    ignorable: false,
    sensitivity: "local" as const,
  };
}

function eventIdentity(value: Record<string, unknown> | undefined): Record<string, string> {
  if (!value) return {};
  const result: Record<string, string> = {};
  for (const key of [
    "turnId",
    "stepId",
    "callId",
    "approvalId",
    "receiptId",
    "parentRunId",
    "childRunId",
    "delegationId",
  ] as const) {
    if (typeof value[key] === "string") result[key] = value[key];
  }
  return result;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function checkpointRestoreAttempt(
  records: readonly RunStateRecord[],
  runId: string,
  operationId: string,
): CheckpointRestoreFact | undefined {
  const attempts = records.flatMap((record) => {
    if (record.kind !== "checkpoint_restore") return [];
    const payload = asRecord(record.payload);
    if (
      record.runId !== runId ||
      payload?.schemaVersion !== 1 ||
      typeof payload.operationId !== "string" ||
      typeof payload.checkpointId !== "string" ||
      typeof payload.fingerprint !== "string" ||
      (payload.state !== "started" && payload.state !== "committed")
    ) {
      throw new CoreMindError("run_state_corrupt", "Checkpoint 恢复 Fact 损坏");
    }
    return [payload as unknown as CheckpointRestoreFact];
  });
  const matching = attempts.filter((attempt) => attempt.operationId === operationId);
  if (matching.length === 0) return undefined;
  const first = matching[0]!;
  if (
    first.state !== "started" ||
    matching.length > 2 ||
    matching.some(
      (attempt, index) =>
        attempt.fingerprint !== first.fingerprint ||
        attempt.checkpointId !== first.checkpointId ||
        (index === 1 && attempt.state !== "committed"),
    )
  ) {
    throw new CoreMindError("run_state_corrupt", "Checkpoint 恢复 Fact 状态链损坏");
  }
  return matching.at(-1);
}

export { ProtocolHost as WorkerServer };
