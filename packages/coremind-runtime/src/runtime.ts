import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import type { Model } from "@earendil-works/pi-ai";
import {
  type AgentConfig,
  type CoreMindConfig,
  RuntimeLimitsSchema,
  type ToolConfig,
  type ToolEffectDeclaration,
} from "coremind-config";
import { SKILLS } from "coremind-templates";
import { resolveSelectedSkills } from "coremind-templates/internal";
import {
  type ArtifactRecord,
  ArtifactStore,
  extractArtifactRecord,
  inferLegacyToolCapability,
  type ResolvedToolCapability,
  recoveryDispositionFor,
  resolveToolCapability,
  wrapToolWithArtifactCapture,
} from "coremind-tools";
import {
  buildToolsWithExecutionEnvironment,
  configuredToolSource,
  createPlatformExecutionEnvironment,
  type ExecutionEnvironment,
  resolveExecutionEnvironment,
} from "coremind-tools/internal";
import {
  bindActiveRun,
  boundDelegationDispositionExecutor,
  boundDelegationExecutor,
  type DelegationExecutionOutput,
} from "./active-run-binding.js";
import type {
  AgentDriver,
  AgentDriverAfterToolCallContext,
  AgentDriverBeforeToolCallContext,
  AgentDriverContextContract,
  AgentDriverDeclarationSelection,
  AgentDriverHarness,
  AgentDriverToolResult,
} from "./agent-driver.js";
import { type AgentBuildContext, buildAgentDriver } from "./agent-factory.js";
import { type ResolvedRuntimeLimits, RunBudgetController, resolveRuntimeLimits } from "./budget.js";
import {
  type CheckpointDiff,
  CheckpointManager,
  type CheckpointRecord,
  inspectCheckpoint as inspectStoredCheckpoint,
  restoreCheckpoint as restoreStoredCheckpoint,
} from "./checkpoint.js";
import {
  CHILD_RUN_LIMIT_DEFAULTS,
  type ChildRunBudgetAllocation,
  type ChildRunContinuationGate,
  ChildRunCoordinator,
  type ChildRunCoordinatorOptions,
  type ChildRunDelegationRequest,
  type ChildRunExecutionInput,
  type ChildRunHandle,
  type ChildRunModelSnapshot,
  type ChildRunPolicySnapshot,
  type ChildRunResult,
  childRunInputFingerprint,
} from "./child-run.js";
import {
  type CoreMindChildRunAdapter,
  createCoreMindChildRunAdapter,
  isCoreMindChildRunAdapter,
} from "./child-runtime-adapter.js";
import {
  assessRuntimeEngineeringEvidence,
  createToolExecutionEvidence,
} from "./coding/runtime-engineering-evidence.js";
import {
  type BranchMessage,
  projectBranchMessages,
  projectContextCompactionLedger,
  projectRawBranchMessages,
} from "./compaction-projection.js";
import {
  type ContextCompactionLedgerEntry,
  ContextLifecycleError,
  ContextLifecycleManager,
  type ContextLifecyclePreparation,
} from "./context-lifecycle.js";
import { type ContextPlanStep, projectContextTaskState } from "./context-task-state.js";
import {
  type ControlApplyResult,
  ControlInbox,
  type ControlReceipt,
  type InternalRunControlCommand,
  type RunControlCommand,
} from "./control-inbox.js";
import {
  buildDelegatedInitialPrompt,
  resolveDelegatedContextReferences,
} from "./delegated-context.js";
import {
  createDelegationAgentTool,
  createDelegationDispositionAgentTool,
  DELEGATION_DISPOSITION_TOOL_CAPABILITY,
  DELEGATION_DISPOSITION_TOOL_EFFECT,
  DELEGATION_DISPOSITION_TOOL_NAME,
  DELEGATION_TOOL_CAPABILITY,
  DELEGATION_TOOL_EFFECT,
  DELEGATION_TOOL_NAME,
  type DelegationToolArgs,
  parseDelegationDispositionToolArgs,
  parseDelegationToolArgs,
  resolveDelegationAllocation,
  resolveDelegationHierarchyLimits,
} from "./delegation-tool.js";
import {
  createEffectReceiptBinding,
  type EffectReceiptBinding,
  fingerprintEffectReceiptValue,
  projectEffectReceiptBindings,
} from "./effect-receipt-binding.js";
import { CoreMindError, isErrorCode } from "./errors.js";
import { type CoreMindEvent, extractAgentError, extractText } from "./events.js";
import { normalizeExecutionError } from "./execution-error.js";
import { enforceExecutionSecurity } from "./execution-security.js";
import type { FactDurabilityReceipt } from "./fact-ledger.js";
import { HostVerificationGate, type HostVerificationRequest } from "./host-verification.js";
import { type CallId, type RunId, receiptId, type StepId, type TurnId } from "./ids.js";
import {
  claimInput,
  completeInput,
  controlInputId,
  createInputReceipt,
  discardInput,
  foldInputReceipts,
  type InputId,
  inputFingerprint,
  isControlInputId,
  newInputId,
  receiptStatusOf,
} from "./input-receipt.js";
import {
  LifecycleExtensionHost,
  type LifecycleExtensionPolicy,
  type LifecycleExtensionReceipt,
} from "./lifecycle-extension.js";
import { LoopRunner, type LoopStepRequest } from "./loop-runner.js";
import { createMcpRun, type McpHostOperation, type PreparedMcpTool } from "./mcp-runtime.js";
import {
  createTelemetryConfigurationFact,
  type LocalObservabilityProjection,
  projectLocalObservability,
  type TelemetryConsentFact,
  TelemetryEgressController,
  type TelemetryEgressControllerOptions,
  type TelemetryPolicy,
  validateTelemetryConsentBinding,
  validateTelemetryConsentFact,
} from "./observability.js";
import {
  DurableOperation,
  type DurableOperationSnapshot,
  type OperationEvent,
  restoreDurableOperation,
} from "./operation-state.js";
import { Orchestrator, type StepOutput } from "./orchestrator.js";
import { type ProjectCodeTrustRequest, prepareProjectCodeImports } from "./project-code-trust.js";
import { type ChildRunTreeProjection, ProjectionEngine, type RunProjection } from "./projection.js";
import {
  buildProviderRuntime,
  contextCapabilityCandidatesForModel,
  type ProviderRuntime,
  resolveProviderModel,
  type SecretResolver,
} from "./provider.js";
import type { CoreMindMessage } from "./public-message.js";
import { adaptCoreMindTool, type CoreMindToolDefinition } from "./public-tool.js";
import { createProviderRequestReplayFact } from "./replay-kit.js";
import {
  analyzeRunMetrics,
  assessConfiguredReleaseReadiness,
  createEvaluationReport,
  type EvaluationReport,
  type ReleaseReadiness,
  type RunMetrics,
  type RunOutcome,
} from "./result.js";
import { classifyRetry, runWithTransientRetry } from "./retry-policy.js";
import { RunContext } from "./run-context.js";
import { RunEffectCoordinator } from "./run-effect-coordinator.js";
import { RunKernel } from "./run-kernel.js";
import {
  FileRunStore,
  fingerprintRunConfig,
  isManagedRunPath,
  RunStateJournal,
  type RunStateRecord,
  type RunStore,
  type RunStoreDurability,
} from "./run-state.js";
import { RunTerminalizer } from "./run-terminalizer.js";
import { registerCoreMindRuntimeInstance } from "./runtime-instance-authority.js";
import {
  CoreMindSession,
  type CoreMindSessionOptions,
  copySessionHistory,
  historySessionSnapshot,
  isManagedSessionPath,
  openWritableSession,
  rememberSessionHistory,
  sessionSnapshot,
} from "./session.js";
import { compactSessionInRun } from "./session-maintenance.js";
import {
  bindSessionNavigation,
  type ChatSessionTree,
  type SessionNavigation,
} from "./session-tree.js";
import { assertJsonSerializable } from "./session-v4/session/session.js";
import {
  acquireSessionWriteLease,
  type SessionWriteLease,
  withSessionWriteLease,
} from "./session-write-lease.js";
import {
  assertSkillSnapshotSize,
  freezeSkillSnapshot,
  restoreSkillSnapshot,
  SKILL_TOOL_CAPABILITY,
  SKILL_TOOL_EFFECT,
  SKILL_TOOL_NAME,
  SkillExecution,
  type SkillLoadFact,
  type SkillSelection,
  type SkillSnapshot,
  skillPrefixContents,
} from "./skill-runtime.js";
import { createRunSnapshot, type RunSnapshot } from "./snapshot.js";
import { buildTaskToolDriver, type TaskToolRequest } from "./task-tool-driver.js";
import { type ToolCallIdentity, ToolExecutionEngine } from "./tool-call-lifecycle.js";
import { toolCapabilityCallKey } from "./tool-capability-identity.js";
import {
  DISCOVER_TOOLS_NAME,
  restoreToolDiscovery,
  restoreToolDiscoveryContinuations,
  type ToolDiscoveryCallBinding,
  ToolDiscoveryExecution,
  type ToolDiscoveryPrepared,
  type ToolDiscoverySearchFact,
} from "./tool-discovery.js";
import { TOOL_DISCOVERY_DECLARATION } from "./tool-discovery-declaration.js";
import { type ApprovalDecision, type ToolApprovalRequest, ToolPolicy } from "./tool-policy.js";
import { type CoreMindTraceEvent, redactSensitiveText, TraceRecorder } from "./trace.js";
import { TurnTracker } from "./turn-tracker.js";
import {
  canonicalizeWorkspace,
  type WorkspaceLeaseHandle,
  WorkspaceLeaseService,
} from "./workspace-lease.js";

type RuntimeHarness = AgentDriverHarness & {
  prepareMcpTools?: (signal?: AbortSignal) => Promise<AgentTool[]>;
  refreshMcpTools?: AgentBuildContext["refreshMcpTools"];
  discoveryTool?: AgentTool;
  registerToolSource?: (name: string, source: ToolConfig | undefined) => void;
};

type AgentDriverBuilder = (input: {
  onEvent: (event: CoreMindEvent) => void;
  harness?: RuntimeHarness;
  sessionMessages?: CoreMindMessage[];
  skillTool?: AgentTool;
  mcpTools?: AgentTool[];
  discoveryTool?: AgentTool;
  taskTool?: TaskToolRequest;
}) => AgentDriver;

export interface CoreMindRuntimeOptions {
  /** 宿主明确批准配置脚本及其依赖按宿主权限加载；不授予工具执行权限。 */
  approveProjectCode?: (
    request: ProjectCodeTrustRequest,
    signal?: AbortSignal,
  ) => boolean | Promise<boolean>;
  /** 宿主模式的持久验证请求通知；通过 acceptControl 回复，返回值不代表通过。 */
  onVerification?: (request: HostVerificationRequest) => void;
  /** 已校验的配置 */
  config: CoreMindConfig;
  /** 配置文件所在目录（脚本工具相对路径、会话目录基准） */
  configDir: string;
  /** 工作目录（默认 process.cwd()） */
  cwd?: string;
  /** 环境变量（默认 process.env） */
  env?: NodeJS.ProcessEnv;
  /** 工具执行环境；缺省与 env 相同，Child Runtime 必须传入脱敏副本。 */
  toolEnv?: NodeJS.ProcessEnv;
  /** Provider Adapter 使用的后端无关秘密解析器。 */
  secretResolver?: SecretResolver;
  /** 宿主显式拥有的 MCP 认证会话；Run 只借用，Child 不继承。 */
  mcpAuthentication?: import("coremind-tools").McpAuthentication;
  /** 首条用户输入（注册为 {{prompt}} 变量；单 agent 模式的输入） */
  initialPrompt?: string;
  /** 事件回调；持久轨迹事件附带原 Run 来源，旁路通知可能没有来源。 */
  events?: (event: CoreMindEvent, entry?: CoreMindTraceEvent) => void;
  /** 带运行标识、顺序和时间戳的结构化轨迹回调。 */
  trace?: (entry: CoreMindTraceEvent) => void;
  /** ask/assisted 模式下由宿主实现的人类审批回调。 */
  approveTool?: (request: ToolApprovalRequest) => Promise<ApprovalDecision>;
  /** 自定义 RunStore；缺省写入配置目录下 .coremind/runs。 */
  runStore?: RunStore;
  /** 可选 Child Run 深模块；父身份、Journal 与 RunStore 始终由当前 Runtime 注入。 */
  childRuns?: Omit<
    ChildRunCoordinatorOptions,
    "parentRunId" | "parentJournal" | "runStore" | "reserveParentBudget" | "adapter"
  > & { adapter: CoreMindChildRunAdapter };
  /** 仅供真实 Child Runtime Adapter 绑定并自检本次委派；必须保留同一不可替换输入对象。 */
  childRunAuthority?: ChildRunExecutionInput;
  /** 继续一个没有 finish 记录的意外中断运行。 */
  resumeRunId?: string;
  /** 预生成的 runId（worker/客户端先取消后执行的场景；resume 时忽略） */
  runId?: string;
  /** 入口已接受的 Protocol v2 start 身份；随 start/resume Fact 持久化供 Host 重建。 */
  protocolStart?: ProtocolStartIdentity;
  /** 通过稳定 CoreMind 契约注入的 TypeScript 或跨语言工具。 */
  toolDefinitions?: CoreMindToolDefinition[];
  /** 显式注册、信任并授权的进程内生命周期扩展；不会扫描项目目录。 */
  lifecycleExtensions?: LifecycleExtensionPolicy;
  /** 可选 Telemetry 传输 seam；模式与字段范围来自已校验配置。 */
  telemetry?: Omit<TelemetryEgressControllerOptions, "policy"> & {
    /** 必须在任何 export 前以 critical Fact 持久化的显式授权。 */
    consents?: TelemetryConsentFact[];
  };
  /** ProtocolHost 控制应用 seam；持久顺序由 Runtime ControlInbox 负责。 */
  applyControl?: (command: RunControlCommand) => Promise<ControlApplyResult>;
  signal?: AbortSignal;
  /** 会话 id：落盘文件名标识（断点续聊恢复二期提供） */
  sessionId?: string;
  /** 工作流总步骤上限（护栏，默认 100） */
  maxSteps?: number;
  /** 单步骤超时毫秒（护栏，默认 300000 = 5 分钟；0 = 不超时） */
  stepTimeoutMs?: number;
}

export interface ProtocolStartIdentity {
  resumeOperation?: { operationId: string; expectedSequence: number };
  protocolVersion: "2.0";
  method: "run" | "chat" | "resume";
  fingerprint: string;
  acceptedAt: string;
  toolRegistrations?: Array<{
    registrationId: string;
    toolId: string;
    name: string;
    definitionFingerprint: string;
  }>;
}

export interface ProtocolToolResultFact {
  schemaVersion: 1;
  resultId: string;
  runId: string;
  callId: string;
  registrationId: string;
  requestFingerprint: string;
}

interface PendingProtocolToolResultFact {
  fact: ProtocolToolResultFact;
  fingerprint: string;
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: unknown) => void;
  appendStarted: boolean;
}

export interface RunResult {
  runId: string;
  /** 通用 durable operation 的权威外围状态；Workflow/Loop 细节仍由各自快照负责。 */
  operation: DurableOperationSnapshot;
  outcome: RunOutcome;
  metrics: RunMetrics;
  evaluation: EvaluationReport;
  releaseReadiness: ReleaseReadiness;
  trace: CoreMindTraceEvent[];
  runStateFile?: string;
  checkpoints: CheckpointRecord[];
  /** workflow 步骤输出（saveAs → 输出） */
  outputs: Map<string, StepOutput>;
  /** agent 名 → 最终消息 */
  messages: Map<string, CoreMindMessage[]>;
  /** 主输出文本（CLI --print 直接打印） */
  transcript: string;
  /** 会话文件路径（已落盘时） */
  sessionFile?: string;
  /** 本轮产生或因敏感内容而阻断的完整输出记录。 */
  artifacts?: ArtifactRecord[];
  /** 四个只读生命周期事件的扩展执行收据。 */
  extensions?: LifecycleExtensionReceipt[];
  /** CLI、Worker、TypeScript SDK 与 Python SDK 共用的纯 JSON 权威快照。 */
  snapshot: RunSnapshot;
  /** 默认开启、从 Facts 派生的本地观测；外传交付状态不参与恢复。 */
  observability: LocalObservabilityProjection;
  /** 从 canonical Facts 重建的完整 Child Run tree；没有委派时省略。 */
  childRuns?: ChildRunTreeProjection;
}

/**
 * CoreMind 运行时门面：配置 → provider/工具/agent → 执行。
 * 库形式嵌入入口：buildAgentFromConfig / CoreMindRuntime.create().run()
 */
export class CoreMindRuntime {
  /** 最近创建的每个 agent 实例（收集最终消息/落盘用） */
  private readonly lastAgents = new Map<string, AgentDriver>();
  /** 恢复的会话上下文消息数（0 = 未恢复） */
  readonly resumedContextLength: number;
  /** 主 agent 名（会话归属） */
  private readonly mainAgentName: string;
  /** 恢复视图（作为主 agent 初始消息） */
  private readonly sessionMessages?: CoreMindMessage[];
  /** agent 名 → 注入的技能内容 */
  private readonly skillsByAgent: Map<string, string[]>;
  private activeHarnessFactory?: (agentName: string, stepId?: string) => RuntimeHarness;
  /** 并发 run() 检测（R7）：进行中的 run promise */
  private activeRunPromise?: Promise<RunResult>;
  /** 当前 run 的 journal（persistSession 的准入/abort 语义用） */
  private runJournal?: RunStateJournal;
  /** 当前或最近一次 run 的 canonical store（只读 Projection 查询用）。 */
  private activeRunStore?: RunStore;
  /** 本次 run 打开的会话（压缩条目落盘与 persist 复用同一句柄） */
  private activeSession?: CoreMindSession;
  /** 会话树已落盘视图消息 + 来源条目 id（压缩替换范围的桥接） */
  private sessionBranch?: BranchMessage[];
  /** 压缩后 agent 消息数组中被会话树代表的前缀长度（persist 跳过，避免重复落盘） */
  private compactedPrefixEnd?: number;

  private constructor(
    private readonly config: CoreMindConfig,
    private readonly agentConfigs: Map<string, AgentConfig>,
    private readonly agentModels: Map<string, Model<any>>,
    private readonly driverBuilders: Map<string, AgentDriverBuilder>,
    private readonly toolEffectsByAgent: Map<string, Map<string, ToolEffectDeclaration>>,
    private readonly toolCapabilitiesByAgent: Map<string, Map<string, ResolvedToolCapability>>,
    private readonly providerRuntime: ProviderRuntime,
    private readonly executionEnvironment: ExecutionEnvironment,
    private readonly workspaceLeaseService: WorkspaceLeaseService,
    private readonly options: CoreMindRuntimeOptions,
    sessionMessages: CoreMindMessage[] | undefined,
    resumedContextLength: number,
    skillsByAgent: Map<string, string[]>,
  ) {
    registerCoreMindRuntimeInstance(this);
    this.sessionMessages = sessionMessages;
    this.resumedContextLength = resumedContextLength;
    this.mainAgentName = config.defaultAgent ?? firstKey(config.agents) ?? "";
    this.skillsByAgent = skillsByAgent;
    bindSessionNavigation(this, (agentName, history, operation) =>
      navigateRuntimeSession(this, agentName, history, operation),
    );
    const slot = executionSlotFor(this);
    slot.sessionAgent = this.mainAgentName;
    if (options.sessionId && config.session?.enabled) {
      slot.sessionOptions = {
        dir: sessionDir(config, options.configDir),
        sessionId: options.sessionId,
        cwd: options.cwd ?? process.cwd(),
      };
    }
    // 这些读取只用于保留已冻结的私有声明布局；执行状态已迁移到 RunContext。
    void this.lastAgents;
    void this.activeHarnessFactory;
    void this.activeRunPromise;
    void this.runJournal;
    void this.activeSession;
  }

  /** 由配置构建运行时（注册 provider、构建工具与全部 agent 定义） */
  static async create(options: CoreMindRuntimeOptions): Promise<CoreMindRuntime> {
    return CoreMindRuntime.createWithWorkspaceLease(options, new WorkspaceLeaseService());
  }

  /** 同一父子树复用一个 Lease 服务；跨进程一致性仍由 canonical lock file 提供。 */
  private static async createWithWorkspaceLease(
    options: CoreMindRuntimeOptions,
    workspaceLeaseService: WorkspaceLeaseService,
    frozenSkills?: SkillSnapshot,
  ): Promise<CoreMindRuntime> {
    const { config, configDir } = options;
    const maxTimerDelay = RuntimeLimitsSchema.properties.stepTimeoutMs.maximum!;
    for (const [field, delay] of [
      ["runtime.runTimeoutMs", config.runtime?.runTimeoutMs],
      ["runtime.stepTimeoutMs", options.stepTimeoutMs ?? config.runtime?.stepTimeoutMs],
    ] as const) {
      if (delay !== undefined && (!Number.isInteger(delay) || delay < 0 || delay > maxTimerDelay)) {
        throw new CoreMindError(
          "invalid_config",
          `${field} 须为 0 到 ${maxTimerDelay} 之间的整数毫秒`,
        );
      }
    }
    if (
      config.schemaVersion !== 3 &&
      [config.tools ?? [], ...Object.values(config.agents).map((agent) => agent.tools ?? [])].some(
        (tools) => tools.some((tool) => tool.exposure === "deferred"),
      )
    ) {
      throw new CoreMindError("invalid_config", "deferred 必须显式配置 schemaVersion: 3");
    }
    const cwd = options.cwd ?? process.cwd();
    const env = options.env ?? process.env;
    const requestedToolEnv = options.toolEnv ?? env;
    const toolEnv = options.childRunAuthority
      ? delegatedToolEnvironment(requestedToolEnv)
      : requestedToolEnv;
    enforceExecutionSecurity(config);
    const emit = options.events ?? (() => {});
    if (options.toolDefinitions?.some((definition) => definition.name === DELEGATION_TOOL_NAME)) {
      throw new CoreMindError("invalid_tool", "自定义工具不得使用内建工具名 delegate");
    }
    if (options.childRunAuthority && (options.toolDefinitions?.length ?? 0) > 0) {
      throw new CoreMindError(
        "child_run_policy_escalation",
        "Child Runtime 不接受缺少内建 provenance 的注入工具",
      );
    }
    if (
      options.childRunAuthority &&
      (options.mcpAuthentication !== undefined ||
        config.mcp !== undefined ||
        Object.values(config.agents).some((agent) => agent.mcpResources !== undefined) ||
        [
          config.tools ?? [],
          ...Object.values(config.agents).map((agent) => agent.tools ?? []),
        ].some((tools) => tools.some((tool) => "mcp" in tool)))
    ) {
      throw new CoreMindError(
        "child_run_policy_escalation",
        "Child Runtime 不接受宿主本地服务工具",
      );
    }

    const beforeScriptImport = await prepareProjectCodeImports(
      config,
      configDir,
      options.approveProjectCode,
      options.signal,
    );

    // 1. provider（解析模型，警告转发）
    const providerRuntime = await buildProviderRuntime(
      config.provider,
      env,
      options.secretResolver,
    );
    for (const warning of providerRuntime.warnings) {
      emit({ type: "error", message: warning, fatal: false });
    }

    // 2. 每个 agent：构建工具与技能（Agent 实例按需创建，避免并发冲突）
    const agentConfigs = new Map<string, AgentConfig>();
    const agentModels = new Map<string, Model<any>>();
    const driverBuilders = new Map<string, AgentDriverBuilder>();
    const toolEffectsByAgent = new Map<string, Map<string, ToolEffectDeclaration>>();
    const toolCapabilitiesByAgent = new Map<string, Map<string, ResolvedToolCapability>>();
    const skillsByAgent = new Map<string, string[]>();
    const artifactStore = new ArtifactStore({ cwd });
    const executionEnvironment = createPlatformExecutionEnvironment({
      workspaceRoot: cwd,
      env: toolEnv,
    });
    const externalTools = (options.toolDefinitions ?? []).map((definition) =>
      wrapToolWithArtifactCapture(adaptCoreMindTool(definition), artifactStore),
    );
    let runtime: CoreMindRuntime | undefined;
    // 自定义技能（生态机制）：配置文件所在目录的 skills/ 下，每个子目录的 README.md 即一个技能
    const restoredSkills =
      frozenSkills ??
      (options.resumeRunId
        ? restoreSkillSnapshot(
            await (
              options.runStore ?? new FileRunStore(path.join(configDir, ".coremind", "runs"))
            ).read(options.resumeRunId),
            config.agents,
          )
        : undefined);
    const selectedSkills: Record<string, SkillSelection> = Object.create(null);
    for (const [name, agentCfg] of Object.entries(config.agents)) {
      const agentModel = resolveProviderModel(providerRuntime, agentCfg.model);
      agentModels.set(name, agentModel);
      const selected = restoredSkills
        ? { ...restoredSkills.agents[name]!, missing: [], warnings: [] }
        : await resolveSelectedSkills(agentCfg.skills ?? [], configDir);
      if (options.resumeRunId && !restoredSkills && selected.standard.length > 0) {
        throw new CoreMindError("context_capability_conflict", "恢复标准技能缺少原 Run 冻结快照");
      }
      selectedSkills[name] = {
        legacyContents: selected.legacyContents,
        standard: selected.standard,
      };
      if (Object.values(selectedSkills).some((selection) => selection.standard.length > 0)) {
        assertSkillSnapshotSize({ version: 1, agents: selectedSkills });
      }
      for (const warning of selected.warnings)
        emit({ type: "error", message: warning, fatal: false });
      if (
        selected.standard.length > 0 &&
        externalTools.some((tool) => tool.name === SKILL_TOOL_NAME)
      ) {
        throw new CoreMindError(
          "invalid_tool",
          "标准技能启用时，自定义工具不得使用 load_skill 名称",
        );
      }
      const toolConfigs = (agentCfg.tools?.length ?? 0) > 0 ? agentCfg.tools : config.tools;
      const { tools, warnings, effects, capabilities } = await buildToolsWithExecutionEnvironment(
        (toolConfigs ?? []).filter((tool) => !("mcp" in tool)),
        {
          cwd,
          configDir,
          env: toolEnv,
          artifactStore,
          beforeScriptImport,
        },
        executionEnvironment,
      );
      if (selected.standard.length > 0 && tools.some((tool) => tool.name === SKILL_TOOL_NAME)) {
        throw new CoreMindError("invalid_tool", "标准技能启用时，脚本工具不得使用 load_skill 名称");
      }
      for (const warning of warnings) {
        emit({ type: "error", message: warning, fatal: false });
      }
      agentConfigs.set(name, agentCfg);
      const delegationTargets = Object.keys(agentCfg.delegation?.targets ?? {});
      const delegationTool =
        delegationTargets.length > 0
          ? createDelegationAgentTool(delegationTargets, async (args, callId) => {
              if (!runtime) {
                throw new CoreMindError("child_run_unavailable", "Runtime 尚未完成初始化");
              }
              return runtime.executeConfiguredDelegation(name, args, callId);
            })
          : undefined;
      const delegationDispositionTool = delegationTool
        ? createDelegationDispositionAgentTool(async (args, callId) => {
            if (!runtime) {
              throw new CoreMindError("child_run_unavailable", "Runtime 尚未完成初始化");
            }
            return runtime.executeConfiguredDelegationDisposition(name, args, callId);
          })
        : undefined;
      const driverTools = [
        ...tools,
        ...externalTools,
        ...(delegationTool ? [delegationTool] : []),
        ...(delegationDispositionTool ? [delegationDispositionTool] : []),
      ];
      const delegationEffects = delegationTool
        ? ([
            [DELEGATION_TOOL_NAME, DELEGATION_TOOL_EFFECT],
            [DELEGATION_DISPOSITION_TOOL_NAME, DELEGATION_DISPOSITION_TOOL_EFFECT],
          ] as const)
        : [];
      const delegationCapabilities = delegationTool
        ? ([
            [DELEGATION_TOOL_NAME, DELEGATION_TOOL_CAPABILITY],
            [DELEGATION_DISPOSITION_TOOL_NAME, DELEGATION_DISPOSITION_TOOL_CAPABILITY],
          ] as const)
        : [];
      toolEffectsByAgent.set(
        name,
        new Map([
          ...effects,
          ...(options.toolDefinitions ?? []).map(
            (definition) => [definition.name, definition.effect] as const,
          ),
          ...delegationEffects,
          ...(selected.standard.length > 0 ? [[SKILL_TOOL_NAME, SKILL_TOOL_EFFECT] as const] : []),
        ]),
      );
      toolCapabilitiesByAgent.set(
        name,
        new Map([
          ...capabilities,
          ...(options.toolDefinitions ?? []).map(
            (definition) =>
              [
                definition.name,
                definition.capability
                  ? resolveToolCapability({
                      tool: definition.name,
                      source: "registered",
                      declaration: definition.capability,
                    })
                  : inferLegacyToolCapability(definition.name, definition.effect),
              ] as const,
          ),
          ...delegationCapabilities,
          ...(selected.standard.length > 0
            ? [[SKILL_TOOL_NAME, SKILL_TOOL_CAPABILITY] as const]
            : []),
        ]),
      );

      // 技能：内置优先，未命中的查自定义目录，仍缺失才告警（不阻断）
      const allContents = skillPrefixContents(selectedSkills[name]!);
      for (const id of selected.missing) {
        emit({
          type: "error",
          message: `技能 ${id} 不存在（内置：${SKILLS.map((s) => s.id).join("、")}；自定义：放配置目录的 skills/${id}/README.md），已忽略`,
          fatal: false,
        });
      }
      skillsByAgent.set(name, allContents);
      driverBuilders.set(
        name,
        ({ onEvent, harness, sessionMessages, skillTool, mcpTools, discoveryTool, taskTool }) => {
          for (const tool of driverTools)
            harness?.registerToolSource?.(tool.name, configuredToolSource(tool));
          if (taskTool)
            return buildTaskToolDriver(
              {
                tools: [
                  ...driverTools,
                  ...(mcpTools ?? []),
                  ...(skillTool ? [skillTool] : []),
                  ...(discoveryTool ? [discoveryTool] : []),
                ],
                agentName: name,
                harness,
                onEvent,
              },
              taskTool,
            );
          return buildAgentDriver(agentCfg, {
            ...(mcpTools?.length ? { refreshMcpTools: harness?.refreshMcpTools } : {}),
            models: providerRuntime.models,
            model: agentModel,
            tools: [
              ...driverTools,
              ...(mcpTools ?? []),
              ...(skillTool ? [skillTool] : []),
              ...(discoveryTool ? [discoveryTool] : []),
            ],
            agentName: name,
            onEvent,
            apiKeyOverride: providerRuntime.apiKeyOverride,
            sessionMessages,
            skillsContent: allContents,
            stableFacts: {
              provider: agentModel.provider,
              model: agentModel.id,
              contextWindow: agentModel.contextWindow,
            },
            promptCacheStatus:
              agentModel.cost.cacheRead > 0 || agentModel.cost.cacheWrite > 0
                ? "available"
                : "unavailable",
            harness,
          });
        },
      );
    }

    // 会话恢复：--session 且 session.enabled 时，打开已有会话注入历史视图（非破坏）
    let sessionMessages: CoreMindMessage[] | undefined;
    let resumedContextLength = 0;
    if (options.sessionId && config.session?.enabled) {
      const dir = sessionDir(config, configDir);
      try {
        const cm = await CoreMindSession.open({ dir, sessionId: options.sessionId, cwd });
        const restored = projectBranchMessages(await cm.branchEntries()).map(
          (item) => item.message,
        );
        sessionMessages = rememberSessionHistory(cm, restored as CoreMindMessage[]);
        resumedContextLength = restored.length;
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        throw new CoreMindError(
          "session_restore_failed",
          `会话 ${options.sessionId} 恢复失败：${detail}`,
        );
      }
    }
    runtime = new CoreMindRuntime(
      config,
      agentConfigs,
      agentModels,
      driverBuilders,
      toolEffectsByAgent,
      toolCapabilitiesByAgent,
      providerRuntime,
      executionEnvironment,
      workspaceLeaseService,
      options,
      sessionMessages,
      resumedContextLength,
      skillsByAgent,
    );
    executionSlotFor(runtime).skills = restoredSkills ?? freezeSkillSnapshot(selectedSkills);
    return runtime;
  }

  /** 按名字创建独立 Driver 实例（每次新实例，消息历史独立） */
  private async createAgent(
    name: string,
    onEvent: (event: CoreMindEvent) => void = this.options.events ?? (() => {}),
    stepId?: string,
    signal?: AbortSignal,
    taskTool?: TaskToolRequest,
  ): Promise<AgentDriver | undefined> {
    const buildDriver = this.driverBuilders.get(name);
    if (!buildDriver) return undefined;
    const context = runContextFor(this);
    const executionId = randomUUID();
    const turnTracker = new TurnTracker();
    const originalHarness = context.harnessFor(name, stepId, executionId);
    signal?.throwIfAborted();
    const mcpTools = await originalHarness?.prepareMcpTools?.(signal);
    signal?.throwIfAborted();
    const harness: RuntimeHarness = {
      ...originalHarness,
      beforePrompt: async () => {
        signal?.throwIfAborted();
        if (originalHarness?.beforePrompt) await originalHarness.beforePrompt();
        if (name === this.mainAgentName) {
          await context.currentControlInbox()?.applyPending("steering");
          await context.currentControlInbox()?.applyPending("follow_up");
        }
        signal?.throwIfAborted();
        if (this.options.signal?.aborted || context.currentJournal()?.isAborted()) {
          throw new CoreMindError("aborted", "控制恢复完成前运行已取消");
        }
      },
      beforeModelRequest: () => {
        signal?.throwIfAborted();
        originalHarness?.beforeModelRequest?.();
      },
      onObservation: (observation) =>
        originalHarness?.onObservation?.(
          observation.type === "control_consumed"
            ? { ...observation, turnId: turnTracker.ensureCurrentTurn(name) }
            : observation,
        ),
    };
    const agent = buildDriver({
      onEvent: (event) => onEvent(turnTracker.withTurnId(event)),
      // 恢复视图只注入主 agent（会话归属者）
      sessionMessages:
        name === this.mainAgentName
          ? (context.initialSessionMessages() ?? this.sessionMessages)
          : undefined,
      harness,
      mcpTools,
      skillTool: executionSlotFor(this).skillExecutions?.get(executionId)?.tool,
      discoveryTool: originalHarness?.discoveryTool,
      taskTool,
    });
    context.registerAgent(name, agent, executionId);
    return agent;
  }

  /** 返回命名 Agent 在项目 Provider 内的固定模型与参数快照。 */
  private modelSnapshotFor(agentName: string, tokenLimit?: number): ChildRunModelSnapshot {
    const model = this.agentModels.get(agentName);
    if (!model) {
      throw new CoreMindError("unknown_agent", `配置中没有可用的 agent：${agentName}`);
    }
    const configuredOptions = this.agentConfigs.get(agentName)?.options;
    const options =
      tokenLimit === undefined
        ? configuredOptions
        : {
            ...configuredOptions,
            maxTokens: Math.min(configuredOptions?.maxTokens ?? model.maxTokens, tokenLimit),
          };
    return {
      providerId: model.provider,
      model: model.id,
      providerConfigFingerprint: fingerprintEffectReceiptValue(this.config.provider ?? null),
      agentPromptFingerprint: fingerprintEffectReceiptValue({
        systemPrompt: this.agentConfigs.get(agentName)?.systemPrompt ?? "",
        skillsContent: this.skillsByAgent.get(agentName) ?? [],
      }),
      agentDelegationFingerprint: fingerprintEffectReceiptValue(
        this.agentConfigs.get(agentName)?.delegation ?? null,
      ),
      ...(options ? { options: structuredClone(options) } : {}),
    };
  }

  /** 只从当前父 Agent 的 Config allowlist 构建可委派模型路由。 */
  private delegationModelRoutesFor(agentName: string): Record<string, ChildRunModelSnapshot> {
    const targets = this.agentConfigs.get(agentName)?.delegation?.targets ?? {};
    return Object.fromEntries(
      Object.keys(targets).map((targetName) => [targetName, this.modelSnapshotFor(targetName)]),
    );
  }

  /** 为同一 Runtime 内所有可能发起委派的 Agent 固化二级模型路由。 */
  private delegationModelRoutes(): Record<string, Record<string, ChildRunModelSnapshot>> {
    return Object.fromEntries(
      [...this.agentConfigs.keys()].map((agentName) => [
        agentName,
        this.delegationModelRoutesFor(agentName),
      ]),
    );
  }

  /** 查询配置中是否存在 Agent，供交互会话在首轮前快速失败。 */
  hasAgent(name: string): boolean {
    return this.agentConfigs.has(name);
  }

  /** 返回交互会话应继承的恢复消息副本。 */
  initialMessagesFor(name: string): CoreMindMessage[] {
    const copied = copySessionHistory(
      executionSlotFor(this).sessionPreviewHistory ?? this.sessionMessages ?? [],
    );
    if (name !== this.mainAgentName) copied.length = 0;
    return copied;
  }

  /**
   * 把一轮交互对话作为完整 Run 执行。
   * 因此 chat/TUI 与无头 run 共用预算、权限、checkpoint、Trace 和失败语义。
   */
  async runAgentTurn(
    agentName: string,
    message: string,
    history: CoreMindMessage[],
    events: (event: CoreMindEvent, entry?: CoreMindTraceEvent) => void,
    signal?: AbortSignal,
  ): Promise<RunResult> {
    if (this.config.loop?.verify.mode === "host") {
      throw new CoreMindError(
        "loop_config_invalid",
        "宿主验收模式须通过 run() 与绑定该 Run 的控制接口执行",
      );
    }
    if (executionSlotFor(this).running || executionSlotFor(this).navigatingSession) {
      throw new CoreMindError("concurrent_run", "同一 Runtime 不支持并发 run() 与交互 Turn");
    }
    if (!this.agentConfigs.has(agentName)) {
      throw new CoreMindError("unknown_agent", `配置中没有可用的 agent：${agentName}`);
    }
    const turnConfig: CoreMindConfig = { ...this.config, defaultAgent: agentName };
    delete turnConfig.workflow;
    const turnRuntime = new CoreMindRuntime(
      turnConfig,
      this.agentConfigs,
      this.agentModels,
      this.driverBuilders,
      this.toolEffectsByAgent,
      this.toolCapabilitiesByAgent,
      this.providerRuntime,
      this.executionEnvironment,
      this.workspaceLeaseService,
      {
        ...this.options,
        config: turnConfig,
        initialPrompt: message,
        events,
        signal,
      },
      history,
      history.length,
      this.skillsByAgent,
    );
    executionSlotFor(turnRuntime).skills = executionSlotFor(this).skills;
    executionSlotFor(turnRuntime).explicitSessionHistory = history;
    executionSlotFor(turnRuntime).expectedSessionSnapshot =
      historySessionSnapshot(history) ??
      (this.sessionMessages ? historySessionSnapshot(this.sessionMessages) : undefined);
    const unbindActiveRun = bindActiveRun(this, {
      acceptInputControl: (command) => {
        const context = executionSlotFor(turnRuntime).kernel?.currentContext();
        const inbox = context?.currentControlInbox();
        const runId = context?.currentRunId();
        if (!inbox || !runId) {
          return Promise.reject(
            new CoreMindError("control_unavailable", "活动 Run 的控制收件箱尚未就绪"),
          );
        }
        return inbox.accept({ schemaVersion: 1, ...command, runId: command.runId ?? runId });
      },
      inspectProjection: () => turnRuntime.inspectPersistedRunProjection(),
      executeDelegation: (parentAgentName, rawArgs, callId) =>
        turnRuntime.executeConfiguredDelegation(parentAgentName, rawArgs, callId),
      executeDelegationDisposition: (parentAgentName, rawArgs, callId) =>
        turnRuntime.executeConfiguredDelegationDisposition(parentAgentName, rawArgs, callId),
    });
    try {
      const result = await turnRuntime.run();
      const preview = executionSlotFor(turnRuntime).sessionPreviewHistory;
      if (preview) executionSlotFor(this).sessionPreviewHistory = copySessionHistory(preview);
      return result;
    } finally {
      unbindActiveRun();
    }
  }

  /** 从已持久化 canonical Facts 重建当前运行视图。 */
  private async inspectPersistedRunProjection(): Promise<RunProjection | undefined> {
    const context = executionSlotFor(this).kernel?.currentContext();
    const runId = context?.currentRunId();
    if (!context || !runId || !this.activeRunStore) return undefined;
    const records = await this.activeRunStore.read(runId);
    return records.length > 0
      ? ProjectionEngine.projectTree(this.activeRunStore, runId)
      : undefined;
  }

  inspectCheckpoint(record: CheckpointRecord): Promise<CheckpointDiff> {
    return inspectStoredCheckpoint(record, this.options.cwd ?? process.cwd());
  }

  restoreCheckpoint(record: CheckpointRecord): Promise<void> {
    return restoreStoredCheckpoint(record, this.options.cwd ?? process.cwd());
  }

  /** 执行：有 workflow 走编排，否则单 agent 直答。返回结果含质量摘要 */
  async run(): Promise<RunResult> {
    const slot = executionSlotFor(this);
    if (slot.running || slot.navigatingSession || boundDelegationExecutor(this)) {
      throw new CoreMindError("concurrent_run", "同一 Runtime 不支持并发执行");
    }
    slot.running = true;
    slot.kernel ??= new RunKernel({
      execute: (context) =>
        executeWithSessionLease(this, this.options, this.config, context, (ownership) =>
          this.executeRunBody(context, ownership),
        ),
    });
    try {
      return await slot.kernel.run();
    } finally {
      try {
        await settleProtocolToolResultFacts(this);
      } finally {
        slot.running = false;
      }
    }
  }

  /** 在活动父 Run 上创建类型化 Child Run；未配置或尚未启动时失败关闭。 */
  async delegateChildRun(request: ChildRunDelegationRequest): Promise<ChildRunHandle> {
    if (!executionSlotFor(this).kernel?.currentContext()) {
      throw new CoreMindError("child_run_unavailable", "当前 Runtime 没有活动父 Run");
    }
    for (let attempt = 0; attempt < 5_000; attempt++) {
      const childRuns = executionSlotFor(this).kernel?.currentContext()?.currentChildRuns();
      if (childRuns) return childRuns.delegate(request);
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    throw new CoreMindError(
      "child_run_unavailable",
      "当前 Runtime 未启用 Child Run 或尚未进入活动状态",
    );
  }

  /** Adapter 执行前验证工厂没有丢失或放宽 Child Run 身份、取消与策略。 */
  async verifyChildRunAuthority(input: ChildRunExecutionInput): Promise<void> {
    if (
      this.options.childRunAuthority !== input ||
      this.options.runId !== input.childRunId ||
      this.options.signal !== input.signal ||
      this.options.initialPrompt !== delegatedInitialPrompt(input.request)
    ) {
      throw new CoreMindError(
        "child_run_identity_mismatch",
        "Child Runtime 未绑定原始委派输入、RunId、AbortSignal 或任务输入",
      );
    }
    if (this.mainAgentName !== input.request.agentName) {
      throw new CoreMindError(
        "child_run_identity_mismatch",
        "Child Runtime 默认 Agent 与持久化 Delegation Target 不一致",
      );
    }
    if ((this.config.workflow?.length ?? 0) > 0 || this.config.loop) {
      throw new CoreMindError(
        "child_run_policy_escalation",
        "Child Runtime 只能执行固定命名目标，不能通过 workflow 或 loop 切换 Agent",
      );
    }
    await assertRuntimeChildPolicyAuthority({
      policy: input.inheritedPolicy,
      config: this.config,
      model: this.modelSnapshotFor(this.mainAgentName),
      executionEnvironment: this.executionEnvironment,
      workspaceRoot: this.options.cwd ?? process.cwd(),
      tools: new Set(this.runtimeAuthorityToolIds()),
      limits: resolveRuntimeLimits(this.config.runtime, {
        maxSteps: this.options.maxSteps,
        stepTimeoutMs: this.options.stepTimeoutMs,
      }),
      enforceRuntimeBudget: true,
      enforceDelegatedToolBoundary: true,
      trustedSkillLoader:
        this.toolCapabilitiesByAgent.get(this.mainAgentName)?.get(SKILL_TOOL_NAME) ===
        SKILL_TOOL_CAPABILITY,
    });
  }

  private runtimeAuthorityToolIds(): string[] {
    const activeAgent = this.options.childRunAuthority ? this.config.defaultAgent : undefined;
    const capabilities = activeAgent
      ? [this.toolCapabilitiesByAgent.get(activeAgent)]
      : [...this.toolCapabilitiesByAgent.values()];
    return [
      ...new Set(
        capabilities.flatMap((items) =>
          items
            ? [...items.keys()].filter(
                (tool) =>
                  tool !== DELEGATION_TOOL_NAME && tool !== DELEGATION_DISPOSITION_TOOL_NAME,
              )
            : [],
        ),
      ),
    ];
  }

  /** 接收已类型化控制；ACK 只由当前 Run 的持久 ControlInbox 产生。 */
  async acceptControl(command: RunControlCommand): Promise<ControlReceipt> {
    if (command.type === "verification" && !this.currentControlInbox()) {
      throw new CoreMindError("control_unavailable", "当前没有可接收宿主验收回复的 Run");
    }
    for (let attempt = 0; attempt < 5_000; attempt++) {
      const inbox = this.currentControlInbox();
      if (inbox) return inbox.accept(command);
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    throw new CoreMindError(
      "control_unavailable",
      `等待 Runtime ${command.runId} 的 ControlInbox 超时`,
    );
  }

  /** 当新的可应用点出现时，重试仍处于 accepted 的持久控制。 */
  async applyPendingControls(): Promise<ControlReceipt[]> {
    const inbox = this.currentControlInbox();
    return inbox?.applyPending() ?? [];
  }

  private currentControlInbox(): ControlInbox | undefined {
    return executionSlotFor(this).kernel?.currentContext()?.currentControlInbox();
  }

  private async createConfiguredChildRunOptions(
    limits: ResolvedRuntimeLimits,
    runStore: RunStore,
  ): Promise<CoreMindRuntimeOptions["childRuns"]> {
    const configuredDelegations = [...this.agentConfigs.entries()].filter(
      ([, agent]) => agent.delegation && Object.keys(agent.delegation.targets).length > 0,
    );
    if (configuredDelegations.length === 0) return undefined;
    if (limits.maxTokens === undefined || limits.maxCostUsd === undefined) {
      throw new CoreMindError(
        "child_run_policy_escalation",
        "启用 Delegation Tool 前必须为 Runtime 显式配置 maxTokens 与 maxCostUsd",
      );
    }
    const permissions = this.config.permissions ?? {};
    const inheritedPolicy = this.options.childRunAuthority?.inheritedPolicy;
    const runtimeBudget: ChildRunBudgetAllocation = inheritedPolicy?.budget ?? {
      tokens: limits.maxTokens,
      toolCalls: limits.maxToolCalls,
      costUsd: limits.maxCostUsd,
      wallTimeMs: limits.runTimeoutMs,
      steps: limits.maxSteps,
      descendants: CHILD_RUN_LIMIT_DEFAULTS.maxDescendants,
    };
    const delegationBudgetPools = Object.fromEntries(
      configuredDelegations.map(([agentName, agent]) => [
        agentName,
        tightenDelegationBudget(agent.delegation!.budget, runtimeBudget),
      ]),
    );
    const delegationHierarchyLimits = Object.fromEntries(
      configuredDelegations.map(([agentName, agent]) => {
        const budget = delegationBudgetPools[agentName]!;
        return [
          agentName,
          {
            maxDepth: Math.min(
              agent.delegation!.limits?.maxDepth ?? CHILD_RUN_LIMIT_DEFAULTS.maxDepth,
              inheritedPolicy?.maxDepth ?? CHILD_RUN_LIMIT_DEFAULTS.maxDepth,
            ),
            maxActiveChildren: Math.min(
              agent.delegation!.limits?.maxActiveChildren ??
                CHILD_RUN_LIMIT_DEFAULTS.maxActiveChildren,
              inheritedPolicy?.maxActiveChildren ?? CHILD_RUN_LIMIT_DEFAULTS.maxActiveChildren,
            ),
            maxDescendants: Math.min(
              agent.delegation!.limits?.maxDescendants ?? CHILD_RUN_LIMIT_DEFAULTS.maxDescendants,
              inheritedPolicy?.maxDescendants ?? CHILD_RUN_LIMIT_DEFAULTS.maxDescendants,
              budget.descendants,
            ),
          },
        ];
      }),
    );
    const parentPolicy: ChildRunPolicySnapshot = {
      depth: inheritedPolicy?.depth ?? 0,
      budget: structuredClone(runtimeBudget),
      permissions:
        inheritedPolicy?.permissions ??
        ({
          mode: permissions.mode ?? "ask",
          workspaceOnly: permissions.workspaceOnly ?? true,
          network: permissions.network ?? "ask",
          tools: [
            ...new Set(
              [...this.toolCapabilitiesByAgent.values()].flatMap((capabilities) => [
                ...capabilities.keys(),
              ]),
            ),
          ],
          paths: ["."],
          credentials: [],
        } satisfies ChildRunPolicySnapshot["permissions"]),
      environment: inheritedPolicy?.environment ?? {},
      model: inheritedPolicy?.model ?? this.modelSnapshotFor(this.mainAgentName),
      workspace:
        inheritedPolicy?.workspace ??
        ({
          canonicalRoot: await canonicalizeWorkspace(this.options.cwd ?? process.cwd()),
          lease: "shared_canonical",
        } satisfies ChildRunPolicySnapshot["workspace"]),
      protectedContextReferences: inheritedPolicy?.protectedContextReferences ?? [],
      protectedContextResolvedReferences: inheritedPolicy?.protectedContextResolvedReferences ?? [],
      delegationModelRoutes: this.delegationModelRoutes(),
      maxDepth: inheritedPolicy?.maxDepth ?? CHILD_RUN_LIMIT_DEFAULTS.maxDepth,
      maxActiveChildren:
        inheritedPolicy?.maxActiveChildren ?? CHILD_RUN_LIMIT_DEFAULTS.maxActiveChildren,
      maxDescendants: Math.min(
        inheritedPolicy?.maxDescendants ?? CHILD_RUN_LIMIT_DEFAULTS.maxDescendants,
        runtimeBudget.descendants,
      ),
    };
    return {
      parentPolicy,
      delegationBudgetPools,
      delegationHierarchyLimits,
      createChildRunId: () => randomUUID(),
      adapter: createCoreMindChildRunAdapter({
        createRuntime: async (authority) => {
          const target = this.config.agents[authority.request.agentName];
          if (!target) {
            throw new CoreMindError(
              "child_run_policy_escalation",
              `委派目标 Agent ${authority.request.agentName} 不存在`,
            );
          }
          const { workflow: _workflow, loop: _loop, mcp: _mcp, ...baseConfig } = this.config;
          const childAgents = structuredClone(this.config.agents);
          for (const agent of Object.values(childAgents)) {
            if (agent.tools) agent.tools = agent.tools.filter(isDelegatedBuiltinToolConfig);
            delete agent.mcpResources;
          }
          childAgents[authority.request.agentName] = {
            ...childAgents[authority.request.agentName]!,
            ...(target.tools ? { tools: target.tools.filter(isDelegatedBuiltinToolConfig) } : {}),
            model: authority.request.model.model,
            options: authority.request.model.options,
          };
          const childConfig: CoreMindConfig = {
            ...baseConfig,
            ...(baseConfig.tools
              ? { tools: baseConfig.tools.filter(isDelegatedBuiltinToolConfig) }
              : {}),
            agents: childAgents,
            defaultAgent: authority.request.agentName,
            runtime: {
              ...baseConfig.runtime,
              maxSteps: authority.request.allocation.steps,
              maxToolCalls: authority.request.allocation.toolCalls,
              maxTokens: authority.request.allocation.tokens,
              maxCostUsd: authority.request.allocation.costUsd,
              runTimeoutMs: authority.request.allocation.wallTimeMs,
              stepTimeoutMs: Math.min(
                baseConfig.runtime?.stepTimeoutMs ?? authority.request.allocation.wallTimeMs,
                authority.request.allocation.wallTimeMs,
              ),
            },
          };
          return CoreMindRuntime.createWithWorkspaceLease(
            {
              config: childConfig,
              configDir: this.options.configDir,
              cwd: this.options.cwd,
              env: this.options.env,
              toolEnv: delegatedToolEnvironment(this.options.env ?? process.env),
              secretResolver: this.options.secretResolver,
              initialPrompt: delegatedInitialPrompt(authority.request),
              events: this.options.events,
              trace: this.options.trace,
              approveTool: this.options.approveTool,
              approveProjectCode: this.options.approveProjectCode,
              runStore,
              runId: authority.childRunId,
              childRunAuthority: authority,
              signal: authority.signal,
            },
            this.workspaceLeaseService,
            executionSlotFor(this).skills,
          );
        },
      }),
    };
  }

  private async executeConfiguredDelegation(
    parentAgentName: string,
    rawArgs: unknown,
    callId: CallId,
  ): Promise<DelegationExecutionOutput> {
    const executeInActiveRun = boundDelegationExecutor(this);
    if (executeInActiveRun) return executeInActiveRun(parentAgentName, rawArgs, callId);
    const { context, childRuns, request } = await this.prepareConfiguredDelegationRequest(
      parentAgentName,
      rawArgs,
      callId,
    );
    const inputFingerprint = childRunInputFingerprint(request);
    const approvedInputFingerprint = context.consumeDelegationApproval(parentAgentName, callId);
    if (approvedInputFingerprint !== inputFingerprint) {
      throw new CoreMindError(
        "child_run_policy_escalation",
        "Delegation Approval 与实际 Child Run 输入指纹不一致",
      );
    }
    const handle = await childRuns.delegate(request);
    const result = await handle.join({ timeoutMs: request.allocation.wallTimeMs });
    const output = {
      childRunId: handle.childRunId,
      delegationId: handle.delegationId,
      result,
    };
    return {
      content: [{ type: "text", text: JSON.stringify(output) }],
      details: output,
    };
  }

  private async executeConfiguredDelegationDisposition(
    parentAgentName: string,
    rawArgs: unknown,
    callId: CallId,
  ): Promise<DelegationExecutionOutput> {
    const executeInActiveRun = boundDelegationDispositionExecutor(this);
    if (executeInActiveRun) return executeInActiveRun(parentAgentName, rawArgs, callId);
    const context = executionSlotFor(this).kernel?.currentContext();
    const call = context?.toolCall(parentAgentName, callId);
    const childRuns = context?.currentChildRuns();
    if (!context || !call || !childRuns) {
      throw new CoreMindError(
        "child_run_unavailable",
        "Delegation Disposition 只能在已登记 Tool Call 的活动父 Run 内执行",
      );
    }
    const args = parseDelegationDispositionToolArgs(rawArgs);
    const disposition = await childRuns.recordDisposition({
      dispositionId: `disposition:${call.turnId}:${call.callId}`,
      delegationId: args.delegationId,
      action: args.action,
      decidedBy: "parent_agent",
      reason: args.reason,
    });
    const output = { delegationId: args.delegationId, disposition };
    return {
      content: [{ type: "text", text: JSON.stringify(output) }],
      details: output,
    };
  }

  /** 在审批和执行阶段生成同一份 Child Run 请求，不产生 Fact 或预留预算副作用。 */
  private async prepareConfiguredDelegationRequest(
    parentAgentName: string,
    rawArgs: unknown,
    callId: CallId,
  ) {
    const context = executionSlotFor(this).kernel?.currentContext();
    const parentRunId = context?.currentRunId();
    const call = context?.toolCall(parentAgentName, callId);
    const childRuns = context?.currentChildRuns();
    if (!context || !parentRunId || !call || !childRuns) {
      throw new CoreMindError(
        "child_run_unavailable",
        "Delegation Tool 只能在已登记 Tool Call 的活动父 Run 内执行",
      );
    }
    const { args, targetTools, allocation, hierarchyLimits } = this.resolveDelegationAuthority(
      parentAgentName,
      rawArgs,
    );
    const permissions = this.config.permissions ?? {};
    const activeRunStore = this.activeRunStore;
    if (!activeRunStore) {
      throw new CoreMindError("child_run_unavailable", "活动父 Run 缺少可解析 Fact 的 RunStore");
    }
    const resolvedReferences = resolveDelegatedContextReferences({
      references: args.references,
      parentFacts: await activeRunStore.read(parentRunId),
      artifacts: context.artifactRecords(),
      inheritedReferences:
        this.options.childRunAuthority?.inheritedPolicy.protectedContextResolvedReferences,
    });
    const request: ChildRunDelegationRequest = {
      delegationId: `delegation:${call.turnId}:${call.callId}`,
      ...(args.recoveryOf ? { predecessorDelegationId: args.recoveryOf } : {}),
      budgetScope: parentAgentName,
      parentTurnId: call.turnId,
      parentStepId: call.stepId ?? `step:${parentAgentName}:default`,
      agentName: args.target,
      task: args.task,
      model: this.modelSnapshotFor(args.target, allocation.tokens),
      workspace: {
        canonicalRoot: await canonicalizeWorkspace(this.options.cwd ?? process.cwd()),
        lease: "shared_canonical",
      },
      lifecyclePolicy: {
        join: "structured",
        cancel: "propagate_parent",
        orphan: "audit_pause",
        detach: "forbidden",
      },
      context: {
        workingSetFingerprint: fingerprintEffectReceiptValue({
          parentRunId,
          parentTurnId: call.turnId,
          task: args.task,
          references: args.references,
          resolvedReferences,
        }),
        references: args.references,
        resolvedReferences,
      },
      allocation,
      hierarchyLimits,
      permissions: {
        mode: permissions.mode ?? "ask",
        workspaceOnly: permissions.workspaceOnly ?? true,
        network: permissions.network ?? "ask",
        tools: targetTools,
        paths: ["."],
        credentials: [],
      },
      environment: {},
    };
    return { context, childRuns, request };
  }

  /** 把用户批准绑定到固定目标、任务、引用和实际生效的六维预算。 */
  private canonicalDelegationApprovalArgs(
    request: ChildRunDelegationRequest,
  ): DelegationToolArgs & {
    limits: ChildRunBudgetAllocation & NonNullable<ChildRunDelegationRequest["hierarchyLimits"]>;
  } {
    return {
      target: request.agentName,
      task: request.task,
      references: [...request.context.references],
      ...(request.predecessorDelegationId ? { recoveryOf: request.predecessorDelegationId } : {}),
      limits: { ...request.allocation, ...request.hierarchyLimits },
    };
  }

  /** 审批前先执行不可被人工批准绕过的 Delegation authority 硬边界。 */
  private resolveDelegationAuthority(
    parentAgentName: string,
    rawArgs: unknown,
  ): {
    args: DelegationToolArgs;
    targetTools: string[];
    allocation: ChildRunBudgetAllocation;
    hierarchyLimits: NonNullable<ChildRunDelegationRequest["hierarchyLimits"]>;
  } {
    const args = parseDelegationToolArgs(rawArgs);
    const delegation = this.agentConfigs.get(parentAgentName)?.delegation;
    const target = delegation?.targets[args.target];
    if (!target) {
      throw new CoreMindError(
        "child_run_policy_escalation",
        `Agent ${parentAgentName} 未获准委派给 ${args.target}`,
      );
    }
    const parentTools = new Set(this.toolCapabilitiesByAgent.get(parentAgentName)?.keys() ?? []);
    const targetAgent = this.agentConfigs.get(args.target);
    const configuredTools =
      (targetAgent?.tools?.length ?? 0) > 0 ? targetAgent!.tools! : (this.config.tools ?? []);
    if (configuredTools.some((tool) => "mcp" in tool) || targetAgent?.mcpResources !== undefined) {
      throw new CoreMindError(
        "child_run_policy_escalation",
        "Child Run 不继承宿主本地服务、工具或凭据",
      );
    }
    const targetTools = [...(this.toolCapabilitiesByAgent.get(args.target)?.keys() ?? [])].filter(
      (tool) => tool !== DELEGATION_TOOL_NAME && isDelegatedSafeToolName(tool),
    );
    const frozenSkillAuthority = needsFrozenSkillAuthority(
      this.config.agents,
      executionSlotFor(this).skills,
      args.target,
    );
    if (frozenSkillAuthority) targetTools.push(SKILL_TOOL_NAME);
    const expandedTools = targetTools.filter(
      (tool) => !parentTools.has(tool) && !(frozenSkillAuthority && tool === SKILL_TOOL_NAME),
    );
    if (expandedTools.length > 0) {
      throw new CoreMindError(
        "child_run_policy_escalation",
        `Delegation Target ${args.target} 的工具超出父 Agent authority：${expandedTools.join("、")}`,
      );
    }
    return {
      args,
      targetTools,
      allocation: resolveDelegationAllocation(target.budget, args.limits),
      hierarchyLimits: resolveDelegationHierarchyLimits(delegation?.limits, args.limits),
    };
  }

  /** run() 主体（并发检测由外层 run() 包装） */
  private async executeRunBody(
    context: RunContext<RuntimeHarness>,
    ownership?: SessionRunOwnership,
  ): Promise<RunResult> {
    context.attachExecutionEnvironment(this.executionEnvironment);
    const started = performance.now();
    const lifecycleHost = this.options.lifecycleExtensions
      ? new LifecycleExtensionHost(this.options.lifecycleExtensions)
      : undefined;
    const runStore =
      this.options.runStore ??
      new FileRunStore(path.join(this.options.configDir, ".coremind", "runs"));
    this.activeRunStore = runStore;
    const configFingerprint = fingerprintRunConfig(this.config);
    const telemetryPolicy = telemetryPolicyFromConfig(this.config);
    const telemetryConfiguration = createTelemetryConfigurationFact(
      telemetryPolicy,
      new Date().toISOString(),
    );
    const telemetryConsents = (this.options.telemetry?.consents ?? []).map((consent) =>
      validateTelemetryConsentFact(consent),
    );
    // 会话树关联：打开会话拿 seq 水位与已落盘视图（压缩条目落盘与重建桥接用）
    let sessionSeqStart: number | undefined;
    let canonicalSessionBranch: BranchMessage[] = [];
    let previousContextCompactions: ContextCompactionLedgerEntry[] = [];
    if (this.options.sessionId && this.config.session?.enabled) {
      const session = await openWritableSession(
        {
          dir: sessionDir(this.config, this.options.configDir),
          sessionId: this.options.sessionId,
          cwd: this.options.cwd ?? process.cwd(),
        },
        ownership!.lease,
      );
      const sessionEntries = await session.branchEntries();
      sessionSeqStart = sessionEntries.reduce((max, entry) => Math.max(max, entry.seq), 0);
      const slot = executionSlotFor(this);
      if (
        slot.explicitSessionHistory !== undefined &&
        slot.expectedSessionSnapshot !== sessionSnapshot(session)
      ) {
        throw new CoreMindError(
          "session_snapshot_stale",
          "会话已被其他运行修改，请重新打开交互历史",
        );
      }
      const branch = projectBranchMessages(sessionEntries);
      context.attachSession(
        session,
        branch,
        slot.explicitSessionHistory ?? branch.map((item) => item.message as CoreMindMessage),
      );
      canonicalSessionBranch = projectRawBranchMessages(sessionEntries);
      previousContextCompactions = projectContextCompactionLedger(sessionEntries);
    }
    const resumeRecords = this.options.resumeRunId
      ? await runStore.read(this.options.resumeRunId)
      : undefined;
    const taskProgram = executionSlotFor(this).taskProgram;
    const storedProgram = (
      resumeRecords?.find((record) => record.kind === "start")?.payload as
        | { taskProgram?: string }
        | undefined
    )?.taskProgram;
    if (resumeRecords && storedProgram !== taskProgram?.id)
      throw new CoreMindError("resume_config_mismatch", "任务调用 Run 必须由原任务作用域恢复");
    const skillSnapshot = executionSlotFor(this).skills;
    if (
      resumeRecords &&
      restoreSkillSnapshot(resumeRecords, this.config.agents)?.sha256 !== skillSnapshot?.sha256
    ) {
      throw new CoreMindError("context_capability_conflict", "原技能快照在恢复准入前已变化");
    }
    executionSlotFor(this).skillExecutions = skillSnapshot ? new Map() : undefined;
    const skillFactDurability: RunStoreDurability = runStore.supportedDurability?.includes(
      "critical",
    )
      ? "critical"
      : "ordinary";
    let deferredTerminalError = restoreDeferredTerminalError(resumeRecords);
    const canRestoreChildRuns =
      this.options.childRuns !== undefined ||
      [...this.agentConfigs.values()].some(
        (agent) => agent.delegation && Object.keys(agent.delegation.targets).length > 0,
      );
    if (resumeRecords && resumeRecords.length > 0 && !canRestoreChildRuns) {
      const childRuns = ProjectionEngine.project(resumeRecords).childRuns;
      if (childRuns && !childRuns.quiescent) {
        throw new CoreMindError(
          "child_run_orphan_audit_required",
          "恢复记录包含未处置 Child Run，必须配置 Child Run Coordinator 完成 orphan audit",
        );
      }
    }
    const resumePlan = resumeRecords
      ? ProjectionEngine.prepareResume(resumeRecords, configFingerprint, this.options.initialPrompt)
      : undefined;
    for (const candidate of resumePlan?.toolReplayCandidates ?? []) {
      const currentCapability =
        this.toolCapabilitiesByAgent.get(candidate.agent)?.get(candidate.tool) ??
        resolveToolCapability({ tool: candidate.tool });
      if (fingerprintEffectReceiptValue(currentCapability) !== candidate.capabilityFingerprint) {
        throw new CoreMindError(
          "tool_capability_conflict",
          `恢复调用 ${candidate.previousCallId} 的 Tool Capability 已漂移，不能自动重放`,
        );
      }
    }
    // 预生成 runId（D-1）：resume 时以恢复记录为准，否则优先使用调用方预生成值
    const runId: RunId = (resumePlan?.runId ?? this.options.runId ?? randomUUID()) as RunId;
    const admission = resumeRecords?.at(-1);
    // 当前 Worker 的明确 resume 准入不取代它刚验证过的暂停绑定。
    const discoveryResumeRecords =
      admission?.kind === "admission" &&
      this.options.protocolStart?.method === "resume" &&
      fingerprintEffectReceiptValue(
        (admission.payload as { protocolStart?: unknown }).protocolStart,
      ) === fingerprintEffectReceiptValue(this.options.protocolStart)
        ? resumeRecords!.slice(0, -1)
        : (resumeRecords ?? []);
    const discoveryContinuations = restoreToolDiscoveryContinuations(discoveryResumeRecords, runId);
    const consumedDiscoveryContinuations = new Set<string>();
    const liveDiscoveryExecutions = new Map<string, ToolDiscoveryExecution>();
    context.attachRunId(runId);
    const effectiveInitialPrompt = resumePlan?.initialPrompt ?? this.options.initialPrompt;
    const admissionRecords =
      !resumePlan && this.options.protocolStart ? await runStore.read(runId) : [];
    if (admissionRecords.some((record) => record.kind !== "admission"))
      throw new CoreMindError("run_id_conflict", "新 Run 已存在执行事实");
    const journal = new RunStateJournal(
      runId,
      runStore,
      resumePlan?.nextJournalSequence ?? admissionRecords.at(-1)?.sequence ?? 0,
    );
    context.attachJournal(journal);
    const operation =
      resumePlan && resumePlan.operationRecords.length > 0
        ? restoreDurableOperation(resumePlan.operationRecords)
        : DurableOperation.create({
            runId,
            operationId: randomUUID(),
            eventId: randomUUID(),
          });
    const persistOperation = (event: OperationEvent): void => {
      const transition = operation.transition(event);
      if (transition.record) journal.operation(transition.record);
    };
    const initialOperationState = operation.snapshot().state;
    if (
      resumePlan &&
      initialOperationState !== "accepted" &&
      initialOperationState !== "running" &&
      initialOperationState !== "paused"
    ) {
      throw new CoreMindError(
        "operation_not_resumable",
        `操作 ${operation.snapshot().operationId} 处于 ${initialOperationState}，不能继续执行`,
      );
    }
    if (resumePlan) {
      journal.resume({
        completedStepIds: [...resumePlan.completedSteps.keys()],
        resumedAt: new Date().toISOString(),
        ...(this.options.protocolStart ? { protocolStart: this.options.protocolStart } : {}),
        ...(this.options.sessionId ? { sessionId: this.options.sessionId } : {}),
        ...(sessionSeqStart !== undefined
          ? { sessionSeqStart, turnSeqStart: sessionSeqStart }
          : {}),
      });
      await journal.appendFact("telemetry_configuration", telemetryConfiguration, {
        durability: "critical",
      });
    } else {
      await journal.appendFact(
        "start",
        {
          configName: this.config.name,
          schemaVersion: this.config.schemaVersion,
          configFingerprint,
          initialPrompt: this.options.initialPrompt,
          ...(taskProgram ? { taskProgram: taskProgram.id } : {}),
          sessionId: this.options.sessionId,
          ...(sessionSeqStart !== undefined
            ? { sessionSeqStart, turnSeqStart: sessionSeqStart }
            : {}),
          operationId: operation.snapshot().operationId,
          telemetry: telemetryConfiguration,
          ...(this.options.protocolStart ? { protocolStart: this.options.protocolStart } : {}),
          ...(skillSnapshot ? { skillSnapshot } : {}),
        },
        { durability: skillSnapshot ? skillFactDurability : "ordinary" },
      );
    }
    for (const consent of telemetryConsents) {
      validateTelemetryConsentBinding(consent, await runStore.read(runId));
      await journal.appendFact("telemetry_consent", consent, { durability: "critical" });
    }
    if (!resumePlan || resumePlan.operationRecords.length === 0) {
      journal.operation(operation.records()[0]!);
    }
    if (operation.snapshot().state === "running") {
      persistOperation({
        eventId: randomUUID(),
        type: "PAUSE",
        reason: "process_interrupted",
      });
    }
    if (operation.snapshot().state === "accepted") {
      persistOperation({ eventId: randomUUID(), type: "START" });
    } else if (operation.snapshot().state === "paused") {
      persistOperation({ eventId: randomUUID(), type: "RESUME" });
    } else {
      throw new CoreMindError(
        "operation_not_resumable",
        `操作 ${operation.snapshot().operationId} 处于 ${operation.snapshot().state}，不能继续执行`,
      );
    }
    await journal.flush();
    const hostVerification =
      this.config.loop?.verify.mode === "host"
        ? new HostVerificationGate({
            runId,
            journal,
            records: await runStore.read(runId),
            timeoutMs: this.config.loop.verify.timeoutMs ?? 60_000,
            notify: this.options.onVerification,
            applyPending: () => context.currentControlInbox()!.applyPending("verification"),
          })
        : undefined;
    const capabilityByCallId = new Map<
      string,
      { tool: string; capability: ResolvedToolCapability }
    >();
    const skillLoadsByCall = new Map<string, SkillLoadFact>();
    const discoverySearchesByCall = new Map<
      string,
      {
        fact: ToolDiscoverySearchFact;
        durable: ToolDiscoverySearchFact[];
      }
    >();
    const discoveryGenerations = new Map<
      string,
      {
        prepared: ToolDiscoveryPrepared;
        receipt?: Promise<FactDurabilityReceipt>;
      }
    >();
    const userEvents = this.options.events ?? (() => {});
    const trace = new TraceRecorder(
      runId,
      (entry) => {
        const toolResultCallId =
          entry.event.type === "tool_result" ? entry.event.callId : undefined;
        const pendingProtocolToolResult = toolResultCallId
          ? executionSlotFor(this).protocolToolResultFacts?.get(
              protocolToolResultKey(entry.runId, toolResultCallId),
            )
          : undefined;
        const skillCallKey =
          toolResultCallId && entry.event.type === "tool_result"
            ? toolCapabilityCallKey(entry.event.agent, entry.event.stepId, toolResultCallId)
            : undefined;
        const skillLoad = skillCallKey ? skillLoadsByCall.get(skillCallKey) : undefined;
        const discoverySearch = skillCallKey
          ? discoverySearchesByCall.get(skillCallKey)
          : undefined;
        const discoveryGeneration =
          entry.event.type === "context_prefix" && entry.event.toolDiscovery
            ? discoveryGenerations.get(entry.event.toolDiscovery.selectionFingerprint)
            : undefined;
        const payload = {
          ...entry,
          ...(pendingProtocolToolResult
            ? { protocolToolResult: structuredClone(pendingProtocolToolResult.fact) }
            : {}),
          ...(skillLoad ? { skillLoad } : {}),
          ...(discoverySearch ? { toolDiscoverySearch: discoverySearch.fact } : {}),
          ...(discoveryGeneration
            ? {
                ...(discoveryGeneration.prepared.catalog
                  ? { toolDiscoveryCatalog: discoveryGeneration.prepared.catalog }
                  : {}),
                toolDiscoverySelection: discoveryGeneration.prepared.selection,
              }
            : {}),
        };
        if (skillCallKey) skillLoadsByCall.delete(skillCallKey);
        const persisted = journal.appendFact("event", payload, {
          durability:
            discoverySearch || discoveryGeneration
              ? "critical"
              : skillLoad
                ? skillFactDurability
                : traceFactDurability(entry.event, capabilityByCallId),
          eventId: entry.eventId,
        });
        if (discoveryGeneration) discoveryGeneration.receipt = persisted;
        if (discoverySearch) {
          discoverySearchesByCall.delete(skillCallKey!);
          void persisted.then(
            () => discoverySearch.durable.push(discoverySearch.fact),
            () => {},
          );
        }
        if (pendingProtocolToolResult) {
          pendingProtocolToolResult.appendStarted = true;
          void persisted
            .then(
              () => pendingProtocolToolResult.resolve(),
              (error) => pendingProtocolToolResult.reject(error),
            )
            .finally(() => {
              const facts = executionSlotFor(this).protocolToolResultFacts;
              const key = protocolToolResultKey(entry.runId, toolResultCallId!);
              if (facts?.get(key) === pendingProtocolToolResult) facts.delete(key);
            });
        }
        this.options.trace?.(structuredClone(entry));
        const callbackEntry = structuredClone(entry);
        userEvents(callbackEntry.event, callbackEntry);
      },
      resumePlan?.previousTrace,
    );
    const collected: CoreMindEvent[] = resumePlan?.previousTrace.map((entry) => entry.event) ?? [];
    // 历史拒绝保留审计与预算，但不决定本次恢复执行的终态。
    const terminalEventCursor = collected.length;
    const toolReplayCandidates = [...(resumePlan?.toolReplayCandidates ?? [])];
    const turnTracker = new TurnTracker();
    const effectBindingByCall = new Map<
      string,
      {
        args: unknown;
        turnId: string;
        tool: string;
        agent: string;
        callId: string;
        stepId?: string;
      }
    >();
    const effectBindingByReceipt = new Map<string, EffectReceiptBinding>();
    // 输入收据（规格 03 §4）：恢复时沿用原 run 的 inputId（收据链连续），否则新生成
    const inputId =
      effectiveInitialPrompt === undefined
        ? undefined
        : (resumedInputId(collected) ?? newInputId());
    // 收据状态由本 run 发出的事件推进（pending → claimed → completed/discarded）；
    // resume 时原 run 已登记（pending/claimed）则本 run 不重复登记与 claim（折叠不允许
    // pending→pending / claimed→claimed），仅收尾按终态推进
    const existingInputState =
      inputId === undefined ? undefined : receiptStatusOf(collected, inputId);
    let inputReceiptState: "pending" | "claimed" | "completed" | "discarded" | undefined =
      existingInputState ?? (inputId === undefined ? undefined : "pending");
    let onToolResultRecorded:
      | ((event: Extract<CoreMindEvent, { type: "tool_result" }>) => void)
      | undefined;
    const lifecycleFinalizers = new Map<string, Promise<void>>();
    const immediateToolRejections = new Map<string, Promise<unknown>>();
    const mcpAuthorizations = new Map<string, Readonly<Record<string, unknown>>>();
    const bindMcpArguments = (agent: string, tool: string, args: unknown): unknown => {
      const authorization = mcpAuthorizations.get(JSON.stringify([agent, tool]));
      return authorization ? { mcp: authorization, arguments: args } : args;
    };
    let lifecycleFailure: CoreMindError | undefined;
    const emitInputEvent = (event: CoreMindEvent): void => {
      collected.push(event);
      trace.record(event);
    };
    const prepareControlInput = (
      command: Extract<RunControlCommand, { type: "steering" | "follow_up" }>,
    ): InputId => {
      const id = controlInputId(runId, command.controlId);
      if (receiptStatusOf(collected, id) === undefined) {
        emitInputEvent(
          createInputReceipt({
            inputId: id,
            contentFingerprint: inputFingerprint(command.message),
          }),
        );
      }
      return id;
    };
    context.attachControlInbox(
      new ControlInbox({
        runId,
        journal,
        records: await runStore.read(runId),
        apply: (command) => {
          if (command.type === "verification") {
            return Promise.resolve(
              hostVerification?.apply(command) ?? {
                status: "rejected",
                reason: "当前 Run 未启用宿主验证",
              },
            );
          }
          if (command.type === "steering" || command.type === "follow_up") {
            const id = prepareControlInput(command);
            if (hostVerification?.waiting) {
              const state = receiptStatusOf(collected, id);
              if (state === "pending" || state === "claimed")
                emitInputEvent(discardInput({ inputId: id }));
              return Promise.resolve({
                status: "rejected",
                reason: "宿主验收期间不能改变候选输入",
              });
            }
          }
          return this.applyRunControl(command, context, deferredTerminalError);
        },
      }),
    );
    // applied 与内存交付间可能中断；没有消费事实时只明确丢弃，不能自动重投。
    const previousInputControls = new Map<
      string,
      Extract<RunControlCommand, { type: "steering" | "follow_up" }>
    >();
    const previouslyApplied = new Set<string>();
    for (const record of resumeRecords ?? []) {
      if (record.kind !== "control") continue;
      const fact = record.payload as {
        controlId: string;
        state: string;
        command?: RunControlCommand;
      };
      if (fact.command?.type === "steering" || fact.command?.type === "follow_up")
        previousInputControls.set(fact.controlId, fact.command);
      if (fact.state === "applied") previouslyApplied.add(fact.controlId);
    }
    for (const id of previouslyApplied) {
      const command = previousInputControls.get(id);
      if (!command) continue;
      const input = prepareControlInput(command);
      if (receiptStatusOf(collected, input) === "pending")
        emitInputEvent(discardInput({ inputId: input }));
    }
    const recordEvent = (event: CoreMindEvent) => {
      let enriched = turnTracker.withTurnId(event);
      if (enriched.type === "tool_call") {
        enriched = {
          ...enriched,
          args: bindMcpArguments(enriched.agent, enriched.tool, enriched.args),
        };
      }
      if (
        (enriched.type === "tool_result" || enriched.type === "tool_lifecycle") &&
        enriched.callId
      ) {
        const call = effectBindingByCall.get(
          toolCapabilityCallKey(enriched.agent, enriched.stepId, enriched.callId),
        );
        if (call) enriched = { ...enriched, turnId: call.turnId };
      }
      if (enriched.type === "tool_call" && enriched.callId && enriched.turnId) {
        const callKey = toolCapabilityCallKey(enriched.agent, enriched.stepId, enriched.callId);
        if (
          effectBindingByCall.has(callKey) ||
          resumePlan?.previousTrace.some(
            ({ event: previous }) =>
              previous.type === "tool_call" &&
              previous.callId !== undefined &&
              toolCapabilityCallKey(previous.agent, previous.stepId, previous.callId) === callKey,
          )
        ) {
          // 不覆盖首次冻结事实；取消分界后的重复输入保持原取消语义。
          lifecycleFailure = journal.isAborted()
            ? new CoreMindError("aborted", "运行已中止，拒绝重复工具调用")
            : new CoreMindError("effect_receipt_conflict", "工具 Call 身份重复，已拒绝后续调用");
          throw lifecycleFailure;
        }
        context.recordToolCall({
          agent: enriched.agent,
          callId: enriched.callId as CallId,
          turnId: enriched.turnId as TurnId,
          ...(enriched.stepId ? { stepId: enriched.stepId as StepId } : {}),
        });
        effectBindingByCall.set(
          toolCapabilityCallKey(enriched.agent, enriched.stepId, enriched.callId),
          {
            args: enriched.args,
            turnId: enriched.turnId,
            tool: enriched.tool,
            agent: enriched.agent,
            callId: enriched.callId,
            ...(enriched.stepId ? { stepId: enriched.stepId } : {}),
          },
        );
      }
      if (enriched.type === "effect_receipt") {
        if (!enriched.agent || !enriched.callId || !enriched.turnId) {
          throw new CoreMindError(
            "effect_receipt_conflict",
            `EffectReceipt ${enriched.idempotencyKey} 缺少 Agent、Turn 或 Call 身份`,
          );
        }
        const callKey = toolCapabilityCallKey(enriched.agent, enriched.stepId, enriched.callId);
        const call = effectBindingByCall.get(callKey);
        const capability = capabilityByCallId.get(callKey)?.capability;
        if (!call || !capability || call.tool !== enriched.tool) {
          throw new CoreMindError(
            "effect_receipt_conflict",
            `EffectReceipt ${enriched.idempotencyKey} 无法绑定到冻结的 Tool Call 与 Capability`,
          );
        }
        const binding = createEffectReceiptBinding({
          runId,
          turnId: call.turnId,
          agent: enriched.agent,
          ...(enriched.stepId ? { stepId: enriched.stepId } : {}),
          callId: enriched.callId,
          tool: enriched.tool,
          args: call.args,
          capability,
        });
        const previous = effectBindingByReceipt.get(enriched.idempotencyKey);
        if (
          previous &&
          fingerprintEffectReceiptValue(previous) !== fingerprintEffectReceiptValue(binding)
        ) {
          throw new CoreMindError(
            "effect_receipt_conflict",
            `EffectReceipt ${enriched.idempotencyKey} 关联了不同的 Run、Turn、Call、参数或 Capability`,
          );
        }
        effectBindingByReceipt.set(enriched.idempotencyKey, binding);
        enriched = { ...enriched, turnId: call.turnId, binding };
      }
      // 事件准入（规格 03 §3）：abort 后的迟到终态事实不入 trace/collected/回调（ADR：不入 Trace 或 journal）
      if (!journal.admitEvent(enriched)) return;
      if (enriched.type === "step_output" && redactSensitiveText(enriched.text) !== enriched.text) {
        throw new CoreMindError("redaction_failed", "步骤输出包含凭据，已阻止持久化与候选验收");
      }
      collected.push(enriched);
      trace.record(
        enriched,
        enriched.type === "context_prefix" && enriched.toolDiscovery
          ? discoveryGenerations.get(enriched.toolDiscovery.selectionFingerprint)?.prepared.eventId
          : undefined,
      );
      if (enriched.type === "tool_result") onToolResultRecorded?.(enriched);
      // 输入被首个 Turn 认领（规格 03 §4：claim 绑定 TurnId；resume 时已 claimed 不再重复）；
      // 排在 agent_start 之后，保证事件顺序：agent_start → input_claimed
      if (enriched.type === "agent_start" && inputReceiptState === "pending") {
        inputReceiptState = "claimed";
        emitInputEvent(claimInput({ inputId: inputId!, turnId: enriched.turnId! }));
      }
    };
    if (inputId !== undefined && existingInputState === undefined) {
      // headless initialPrompt / chat 每轮 message：Run start 时登记 pending 收据（带指纹，
      // 不落原文）；resume 沿用原收据不重复登记
      emitInputEvent(
        createInputReceipt({
          inputId,
          contentFingerprint: inputFingerprint(effectiveInitialPrompt!),
        }),
      );
    }
    const effectCoordinator = new RunEffectCoordinator(runId, recordEvent);
    const emit = (event: CoreMindEvent) => effectCoordinator.emit(event);
    const toolExecutionEngine = new ToolExecutionEngine({
      persist: async (fact) => {
        recordEvent(fact);
      },
    });
    const workspaceLeaseService = this.workspaceLeaseService;
    const workspaceLeaseByCall = new Map<
      string,
      { lease: WorkspaceLeaseHandle; identity: ToolCallIdentity }
    >();
    // 原生文件 Store 的租约关键 Fact 已同步完整前缀；自定义实现仍保留全局屏障。
    const leaseFlushDurability: RunStoreDurability =
      Object.getPrototypeOf(runStore) === FileRunStore.prototype &&
      runStore.commit === FileRunStore.prototype.commit &&
      runStore.barrier === FileRunStore.prototype.barrier
        ? "ordinary"
        : "critical";
    const releaseWorkspaceLease = async (identity: ToolCallIdentity): Promise<void> => {
      const callKey = toolCapabilityCallKey(identity.agent, identity.stepId, identity.callId);
      const held = workspaceLeaseByCall.get(callKey);
      if (!held) return;
      const { lease } = held;
      await journal.flush("critical");
      const lifecycle = toolExecutionEngine.inspect(identity);
      await lease.release({
        activeTools: lifecycle?.terminal ? 0 : 1,
        activeProcesses: 0,
        pendingCriticalFacts: journal.pendingFactCount(),
      });
      workspaceLeaseByCall.delete(callKey);
      emit({
        type: "workspace_lease",
        status: "released",
        canonicalRoot: lease.canonicalRoot,
        lane: lease.lane,
        owner: {
          runId: lease.owner.runId,
          callId: lease.owner.callId,
          pid: lease.owner.pid,
        },
        agent: identity.agent,
        callId: identity.callId,
        ...(identity.stepId ? { stepId: identity.stepId } : {}),
      });
      await journal.flush(leaseFlushDurability);
    };
    const rollbackWorkspaceLease = async (identity: ToolCallIdentity): Promise<void> => {
      const callKey = toolCapabilityCallKey(identity.agent, identity.stepId, identity.callId);
      const held = workspaceLeaseByCall.get(callKey);
      if (!held) return;
      await held.lease.rollbackBeforeExecution();
      workspaceLeaseByCall.delete(callKey);
      emit({
        type: "workspace_lease",
        status: "released",
        canonicalRoot: held.lease.canonicalRoot,
        lane: held.lease.lane,
        owner: {
          runId: held.lease.owner.runId,
          callId: held.lease.owner.callId,
          pid: held.lease.owner.pid,
        },
        agent: identity.agent,
        callId: identity.callId,
        ...(identity.stepId ? { stepId: identity.stepId } : {}),
      });
      await journal.flush(leaseFlushDurability);
    };
    onToolResultRecorded = (event) => {
      const recorded = toolExecutionEngine.inspect({
        ...toolCallIdentity(event.agent, event.stepId, event.callId!),
      });
      const identity = toolCallIdentity(event.agent, event.stepId, event.callId!);
      const callKey = toolCapabilityCallKey(event.agent, event.stepId, event.callId!);
      if ((!recorded || recorded.tool !== event.tool) && !immediateToolRejections.has(callKey))
        return;
      // 仍在结果事件之后的微任务提交；宿主准备只等待同一个 Call 的结果屏障。
      const finalizer = Promise.resolve().then(async () => {
        try {
          await immediateToolRejections.get(callKey);
          await journal.flush();
          await toolExecutionEngine.finalizeResult(identity);
          await releaseWorkspaceLease(identity);
        } catch (error) {
          const failure =
            error instanceof CoreMindError
              ? error
              : new CoreMindError(
                  "durability_barrier_failed",
                  error instanceof Error ? error.message : String(error),
                );
          if (toolExecutionEngine.inspect(identity)?.currentPhase === "observed") {
            await toolExecutionEngine.failResultDurability(identity, failure.message);
          }
          throw failure;
        }
      });
      lifecycleFinalizers.set(callKey, finalizer);
      void finalizer
        .catch((error) => {
          lifecycleFailure =
            error instanceof CoreMindError
              ? error
              : new CoreMindError(
                  "tool_lifecycle_invalid",
                  error instanceof Error ? error.message : String(error),
                );
        })
        .finally(() => {
          if (lifecycleFinalizers.get(callKey) === finalizer) lifecycleFinalizers.delete(callKey);
        });
    };
    const dispatchLifecycle = async (
      lifecycle: Parameters<LifecycleExtensionHost["dispatch"]>[0],
      payload: Record<string, unknown>,
    ) => {
      if (!lifecycleHost) return undefined;
      const result = await lifecycleHost.dispatch(lifecycle, payload);
      for (const receipt of result.receipts) {
        context.recordExtension(receipt);
        emit({
          type: "extension_lifecycle",
          extensionId: receipt.extensionId,
          extensionVersion: receipt.extensionVersion,
          lifecycle: receipt.event,
          status: receipt.status,
          durationMs: receipt.durationMs,
          error: receipt.error,
          denied: receipt.denied,
        });
      }
      return result;
    };
    const workflow = this.config.workflow;
    const loop = this.config.loop;
    const limits = resolveRuntimeLimits(this.config.runtime, {
      maxSteps: this.options.maxSteps,
      stepTimeoutMs: this.options.stepTimeoutMs,
    });
    const budget = new RunBudgetController(limits, emit);
    for (const event of collected) budget.restore(event);
    const childRunOptions =
      this.options.childRuns ?? (await this.createConfiguredChildRunOptions(limits, runStore));
    if (childRunOptions) {
      if (!isCoreMindChildRunAdapter(childRunOptions.adapter)) {
        throw new CoreMindError(
          "child_run_identity_mismatch",
          "CoreMindRuntime 只接受由 createCoreMindChildRunAdapter 创建的受信 Adapter",
        );
      }
      await assertRuntimeChildPolicyAuthority({
        policy: childRunOptions.parentPolicy,
        config: this.config,
        model: this.modelSnapshotFor(this.mainAgentName),
        executionEnvironment: this.executionEnvironment,
        workspaceRoot: this.options.cwd ?? process.cwd(),
        tools: new Set(this.runtimeAuthorityToolIds()),
        limits,
        enforceRuntimeBudget: false,
        enforceDelegatedToolBoundary: false,
      });
      context.attachChildRuns(
        await ChildRunCoordinator.open({
          ...childRunOptions,
          parentRunId: runId,
          parentJournal: journal,
          runStore,
          reserveParentBudget: (allocation) =>
            budget.reserveChild(allocation, performance.now() - started),
        }),
      );
      await context.currentControlInbox()?.applyPending("delegation_disposition");
    }
    const checkpointManager = new CheckpointManager({
      cwd: this.options.cwd ?? process.cwd(),
      rootDir: path.join(this.options.configDir, ".coremind", "checkpoints"),
      runId: trace.runId,
    });
    let checkpointFailure: CoreMindError | undefined;
    let capabilityFailure: CoreMindError | undefined;
    let delegationPolicyFailure: CoreMindError | undefined;
    let delegationDispositionFailure: CoreMindError | undefined;
    const delegationDispositionTurns = new Set<string>();
    const adapterFailures = new Map<string, CoreMindError>();
    const selectedAdapterFailure = (): CoreMindError | undefined =>
      [...adapterFailures.entries()].sort(([left], [right]) =>
        left < right ? -1 : left > right ? 1 : 0,
      )[0]?.[1];
    const checkpointByCallId = new Map<string, string[]>();
    const contextLifecycleManager = new ContextLifecycleManager();
    const contextContracts = new Map<string, AgentDriverContextContract>();
    let contextFailure: ContextLifecycleError | undefined;
    const recordContextFailure = (
      failure: ContextLifecycleError,
      preservedMessages: number,
    ): void => {
      contextFailure = failure;
      emit({
        type: "context_lifecycle_failed",
        code: failure.code,
        reason: failure.reason,
        pausable: failure.pausable,
        preservedMessages,
        providerCallBlocked: true,
      });
    };
    const throwIfContextFailed = (): void => {
      if (contextFailure) throw new CoreMindError(contextFailure.code, contextFailure.message);
    };
    const throwIfDelegationBlocksModel = (): void => {
      const gate = context.currentChildRuns()?.continuationGate();
      if (gate?.status === "disposition_required" && gate.requiredActor === "human") {
        delegationDispositionFailure ??= delegationDispositionRequiredError(gate.delegationId);
        throw delegationDispositionFailure;
      }
      if (gate?.status === "propagate_terminal") throw propagatedChildRunError(gate.result);
    };
    const mcpRun = this.config.mcp
      ? createMcpRun({
          config: this.config,
          configDir: this.options.configDir,
          cwd: this.options.cwd ?? process.cwd(),
          env: this.options.toolEnv ?? this.options.env ?? process.env,
          secretResolver: this.options.secretResolver,
          mcpAuthentication: this.options.mcpAuthentication,
          environment: this.executionEnvironment,
          signal: this.options.signal,
          artifactStore: new ArtifactStore({ cwd: this.options.cwd ?? process.cwd() }),
        })
      : undefined;
    const persistContextCompaction = async (
      preparation: ContextLifecyclePreparation,
      sourceMessages: CoreMindMessage[],
      originalMessageCount: number,
    ): Promise<string | undefined> => {
      const compaction = preparation.compaction;
      if (!compaction) return undefined;
      const activeSession = context.sessionHandle();
      if (!activeSession) {
        throw new ContextLifecycleError(
          "Context 压缩需要可持久化 Session；摘要不能只存在于内存",
          "budget_exhausted",
          "context_budget_exhausted",
        );
      }

      let branch = compaction.ledgerEntry.rebuiltFromCanonical
        ? canonicalSessionBranch
        : (context.sessionBranch() ?? []);
      if (branch.length < sourceMessages.length) {
        await activeSession.appendMessages(sourceMessages.slice(branch.length));
        const appendedEntries = await activeSession.branchEntries();
        canonicalSessionBranch = projectRawBranchMessages(appendedEntries);
        context.replaceSessionBranch(projectBranchMessages(appendedEntries));
        branch = compaction.ledgerEntry.rebuiltFromCanonical
          ? canonicalSessionBranch
          : (context.sessionBranch() ?? []);
      }
      const range = compaction.replacedRange;
      if (range.end > branch.length || !branch[range.start] || !branch[range.end - 1]) {
        throw new ContextLifecycleError(
          "Context 压缩范围无法绑定到 canonical Session Facts",
          "lineage_corrupt",
          "context_lineage_corrupt",
        );
      }
      const summaryMessage = preparation.workingSet.messages[0] as {
        content: string;
        timestamp: number;
      };
      const entry = await activeSession.appendCompaction({
        summary: summaryMessage.content,
        retainedTail: preparation.workingSet.messages.slice(1),
        tokensBefore: compaction.tokensBefore,
        details: {
          fingerprint: compaction.summaryFingerprint,
          rangeStartId: branch[range.start]!.entryId,
          rangeEndId: branch[range.end - 1]!.entryId,
          summaryTimestamp: summaryMessage.timestamp,
          contextLifecycle: compaction.ledgerEntry,
        },
      });
      previousContextCompactions.push(compaction.ledgerEntry);
      const updatedEntries = await activeSession.branchEntries();
      canonicalSessionBranch = projectRawBranchMessages(updatedEntries);
      context.replaceSessionBranch(projectBranchMessages(updatedEntries));
      context.setCompactedPrefixEnd(originalMessageCount);
      return entry.id;
    };
    const policy = new ToolPolicy({
      permissions: this.config.permissions,
      allowedPaths: this.options.childRunAuthority?.inheritedPolicy.permissions.paths,
      protectedPaths: [
        path.resolve(this.options.configDir, ".coremind", "runs"),
        path.resolve(this.options.configDir, ".coremind", "tasks"),
        path.resolve(this.options.cwd ?? process.cwd(), ".coremind", "tasks"),
        path.resolve(this.options.configDir, ".coremind", "checkpoints"),
        path.resolve(this.options.configDir, ".coremind", "quality-overrides.jsonl"),
        path.resolve(this.options.cwd ?? process.cwd(), ".coremind", "quality-overrides.jsonl"),
        path.resolve(this.options.cwd ?? process.cwd(), ".coremind", "artifacts"),
        path.resolve(this.options.cwd ?? process.cwd(), ".coremind", "leases"),
        ...(runStore instanceof FileRunStore
          ? [{ path: path.resolve(runStore.directory), contains: isManagedRunPath }]
          : runStore.pathFor
            ? [path.resolve(runStore.pathFor(runId))]
            : []),
        ...(this.config.session?.enabled
          ? [
              {
                path: sessionDir(this.config, this.options.configDir),
                contains: isManagedSessionPath,
              },
            ]
          : []),
      ],
      cwd: this.options.cwd ?? process.cwd(),
      runId: trace.runId,
      approve: this.options.approveTool,
      createApprovalId: randomUUID,
      delegation: {
        isAssistedPreapproved: (agent, target) =>
          this.agentConfigs.get(agent)?.delegation?.targets[target]?.preapproved === true,
      },
      onApprovalRequired: (request) =>
        emit({
          type: "approval_required",
          approvalId: request.approvalId,
          runId: request.runId,
          agent: request.agent,
          ...(request.callId === undefined ? {} : { callId: request.callId }),
          ...(request.stepId === undefined ? {} : { stepId: request.stepId }),
          tool: request.tool,
          args: request.args,
          argumentsFingerprint: request.argumentsFingerprint,
          delegationInputFingerprint: request.delegationInputFingerprint,
          risk: request.risk,
          effect: request.effect,
          capability: request.capability,
        }),
      onApprovalResolved: (request, decision, reason) => {
        emit({
          type: "approval_resolved",
          approvalId: request.approvalId,
          runId: request.runId,
          decision,
          argumentsFingerprint: request.argumentsFingerprint,
          delegationInputFingerprint: request.delegationInputFingerprint,
        });
        if (reason)
          emit({ type: "policy_denied", agent: request.agent, tool: request.tool, reason });
      },
    });
    const deniedAgents = new Set<string>();
    const activeRunContext = context;
    let modelRequestsOpen = true;
    context.setHarnessFactory((agentName, stepId, executionId) => {
      const agentModel = this.agentModels.get(agentName) ?? this.providerRuntime.model;
      const skillExecution = skillSnapshot?.agents[agentName]?.standard.length
        ? new SkillExecution(skillSnapshot, agentName, resumeRecords, stepId)
        : undefined;
      if (skillExecution) executionSlotFor(this).skillExecutions!.set(executionId!, skillExecution);
      let contextWorkingSet: { sourceLength: number; messages: CoreMindMessage[] } | undefined;
      let providerRequestOrdinal = 0;
      let pendingProviderCapabilityFingerprint: string | undefined;
      const executionEffects = new Map(this.toolEffectsByAgent.get(agentName));
      const executionCapabilities = new Map(this.toolCapabilitiesByAgent.get(agentName));
      const effectiveTools = this.agentConfigs.get(agentName)?.tools?.length
        ? this.agentConfigs.get(agentName)!.tools!
        : (this.config.tools ?? []);
      const discoveryEnabled = effectiveTools.some((tool) => tool.exposure === "deferred");
      if (discoveryEnabled && !runStore.supportedDurability?.includes("critical")) {
        throw new CoreMindError(
          "durability_unsupported",
          "工具发现需要支持 critical 确认的 RunStore",
        );
      }
      let discovery: ToolDiscoveryExecution | undefined;
      let initialDiscovery: ToolDiscoveryPrepared | undefined;
      const durableSearches: ToolDiscoverySearchFact[] = [];
      const discoveryBindings = new Map<string, ToolDiscoveryCallBinding>();
      const toolSources = new Map<
        string,
        { exposure: "direct" | "deferred"; sourceIdentity: string }
      >();
      const withdrawnSources = new Map<string, number>();
      const mcpHostCalls = new Map<string, string>();
      const adapterSelection = (
        selection: NonNullable<ToolDiscoveryExecution["current"]>,
      ): AgentDriverDeclarationSelection =>
        Object.freeze({
          names: [...selection.names, DISCOVER_TOOLS_NAME],
          generation: selection.generation,
          fingerprint: selection.fingerprint,
        });
      const discoverySummary = (selection: NonNullable<ToolDiscoveryExecution["current"]>) => ({
        version: 1 as const,
        catalogFingerprint: selection.catalogFingerprint,
        generation: selection.generation,
        selectionFingerprint: selection.fingerprint,
        toolCount: selection.names.length + 1,
      });
      const checkDiscoveryCall = (tool: string, callId: string) => {
        if (!discovery || tool === DISCOVER_TOOLS_NAME || mcpHostCalls.get(callId) === tool) return;
        try {
          const binding = discovery.assertCallable(tool, discoveryBindings.get(callId));
          discoveryBindings.set(callId, binding);
        } catch (error) {
          adapterFailures.set(
            toolCapabilityCallKey(agentName, stepId, callId),
            normalizeExecutionError(error),
          );
          throw error;
        }
      };
      const harness: RuntimeHarness = {
        maxRetries: loop ? 0 : limits.maxRetries,
        requiresSequentialToolBatch: (tools) => {
          // 只在同批调用争同一租约时串行，保留父写入与独立委派等并发路径。
          const lanes = new Set<ResolvedToolCapability["concurrency"]>();
          for (const tool of tools) {
            const lane = executionCapabilities.get(tool)?.concurrency;
            if (!lane || lane === "parallel") continue;
            if (lanes.has(lane)) return true;
            lanes.add(lane);
          }
          return false;
        },
        waitForToolResult: (callId) =>
          lifecycleFinalizers.get(toolCapabilityCallKey(agentName, stepId, callId)),
        registerContextContract: (contract) => contextContracts.set(executionId!, contract),
        beforeModelRequest: () => {
          const facts = journal.factStatus();
          if (facts.state === "poisoned") {
            throw new CoreMindError(
              "fact_ledger_poisoned",
              `事实账本已失效，不能继续模型请求：${facts.reason}`,
            );
          }
          if (!modelRequestsOpen || facts.terminal) {
            throw new CoreMindError("run_already_finished", "Run 已封闭，不能继续模型请求");
          }
          if (journal.isAborted())
            throw new CoreMindError("aborted", "Run 已取消，不能继续模型请求");
          throwIfContextFailed();
          throwIfDelegationBlocksModel();
          for (const name of discovery?.current?.names ?? []) discovery!.assertCallable(name);
          budget.beforeModelRequest();
        },
        onModelRequestDispatched: ({ providerId, modelId, messages }) => {
          const contract = contextContracts.get(executionId!);
          if (!contract || !pendingProviderCapabilityFingerprint) {
            throw new ContextLifecycleError(
              "Provider 请求缺少已解析的 Context Working Set",
              "budget_exhausted",
              "context_budget_exhausted",
            );
          }
          providerRequestOrdinal += 1;
          emit({
            type: "provider_request",
            agent: agentName,
            ...(stepId ? { stepId } : {}),
            ...(discovery?.current ? { toolDiscovery: discoverySummary(discovery.current) } : {}),
            ...createProviderRequestReplayFact({
              requestId: discovery
                ? `${discovery.catalog.owner.executionId}:${providerRequestOrdinal}`
                : `${agentName}:${stepId ?? "default"}:${providerRequestOrdinal}`,
              providerId,
              modelId,
              messages,
              stablePrefix: contract.stablePrefix,
              toolSchemas: contract.toolSchemas,
              capabilityFingerprint: pendingProviderCapabilityFingerprint,
            }),
          });
          pendingProviderCapabilityFingerprint = undefined;
        },
        throwIfContextFailed,
        executeTool: async ({ call, invoke }) => {
          try {
            return await toolExecutionEngine.executeAdapter(
              toolCallIdentity(agentName, stepId, call.callId),
              () => {
                checkDiscoveryCall(call.tool, call.callId);
                return invoke();
              },
            );
          } catch (error) {
            const normalized = normalizeExecutionError(error);
            if (normalized.code !== "tool_execution_failed") {
              adapterFailures.set(
                toolCapabilityCallKey(agentName, stepId, call.callId),
                normalized,
              );
            }
            throw normalized;
          }
        },
        transformContext: async (messages) => {
          if (contextFailure) return messages;
          while (lifecycleFinalizers.size > 0) {
            await Promise.allSettled([...lifecycleFinalizers.values()]);
          }
          if (lifecycleFailure) throw lifecycleFailure;
          await dispatchLifecycle("before-model", {
            runId,
            agent: agentName,
            stepId,
            messageCount: messages.length,
          });
          const contract = contextContracts.get(executionId!);
          if (!contract) {
            recordContextFailure(
              new ContextLifecycleError(
                `Agent ${agentName} 没有注册可预算的稳定 Context 合同`,
                "invalid_budget",
                "context_capability_conflict",
              ),
              messages.length,
            );
            return messages;
          }
          const remembered = contextWorkingSet;
          const effectiveMessages = remembered
            ? [...remembered.messages, ...messages.slice(remembered.sourceLength)]
            : messages;
          const canonicalMessages = context.sessionHandle()
            ? [
                ...canonicalSessionBranch.map((item) => item.message),
                ...messages.slice(
                  context.compactedPrefixEnd() ??
                    context.initialSessionLength() ??
                    this.resumedContextLength,
                ),
              ]
            : messages;
          const taskState = projectContextTaskState({
            runId,
            agentName,
            initialPrompt: effectiveInitialPrompt,
            projectInstructions: this.agentConfigs.get(agentName)?.systemPrompt,
            permissions: this.config.permissions,
            workflowSteps: this.config.workflow as unknown as ContextPlanStep[] | undefined,
            trace: trace.entries,
          });
          const artifactReferences = context.artifactRecords().flatMap((record) =>
            record.status === "stored" && record.relativePath && record.sha256
              ? [
                  {
                    artifactId: record.artifactId,
                    relativePath: record.relativePath,
                    sizeBytes: record.sizeBytes,
                    sha256: record.sha256,
                  },
                ]
              : [],
          );
          try {
            const preparation = await contextLifecycleManager.prepare({
              providerId: agentModel.provider,
              modelId: agentModel.id,
              resolvedAt: Date.now(),
              capabilityCandidates: contextCapabilityCandidatesForModel(
                this.providerRuntime,
                agentModel,
              ),
              request: {
                messages: effectiveMessages as unknown as CoreMindMessage[],
                stablePrefix: contract.stablePrefix,
                toolSchemas: contract.toolSchemas,
                ...(this.agentConfigs.get(agentName)?.options?.maxTokens === undefined
                  ? {}
                  : {
                      requestedMaxOutputTokens:
                        this.agentConfigs.get(agentName)!.options!.maxTokens,
                    }),
                taskState,
                workspaceRoot: this.options.cwd ?? process.cwd(),
                artifactReferences,
                canonicalMessages: canonicalMessages as unknown as CoreMindMessage[],
                previousCompactions: previousContextCompactions,
                compactionTrigger: "threshold",
              },
            });
            emit({
              type: "context_budget_resolved",
              providerId: preparation.capability.providerId,
              modelId: preparation.capability.modelId,
              capabilityFingerprint: preparation.capability.configFingerprint,
              source: preparation.capability.source,
              confidence: preparation.capability.confidence,
              effectiveContextWindow: preparation.budget.effectiveContextWindow,
              reservedOutputTokens: preparation.budget.reservedOutputTokens,
              availableInputTokens: preparation.budget.availableInputTokens,
              messageTokens: preparation.budget.messageTokens,
              stablePrefixTokens: preparation.budget.stablePrefixTokens,
              toolSchemaTokens: preparation.budget.toolSchemaTokens,
              structuredOutputTokens: preparation.budget.structuredOutputTokens,
              multimodalTokens: preparation.budget.multimodalTokens,
              protocolOverheadTokens: preparation.budget.protocolOverheadTokens,
              safetyMarginTokens: preparation.budget.safetyMarginTokens,
              estimator: preparation.budget.estimator,
              evidence: preparation.evidence.map((item) => item.type),
            });
            const sourceMessages = preparation.compaction?.ledgerEntry.rebuiltFromCanonical
              ? canonicalMessages
              : effectiveMessages;
            const sessionEntryId = await persistContextCompaction(
              preparation,
              sourceMessages,
              messages.length,
            );
            contextWorkingSet = {
              sourceLength: messages.length,
              messages: [...preparation.workingSet.messages],
            };
            skillExecution?.refresh(preparation.workingSet.messages);
            pendingProviderCapabilityFingerprint = preparation.capability.configFingerprint;
            if (preparation.compaction) {
              emit({
                type: "context_compacted",
                beforeTokens: preparation.compaction.tokensBefore,
                afterTokens: preparation.compaction.tokensAfter,
                removedMessages: preparation.compaction.removedMessages,
                strategy: "task-state-v1",
                reason: "threshold",
                summaryFingerprint: preparation.compaction.summaryFingerprint,
                capabilityFingerprint: preparation.capability.configFingerprint,
                lineageDepth: preparation.compaction.ledgerEntry.lineageDepth,
                rebuiltFromCanonical: preparation.compaction.ledgerEntry.rebuiltFromCanonical,
                trigger: preparation.compaction.ledgerEntry.trigger,
                ...(sessionEntryId ? { sessionEntryId } : {}),
              });
            }
            return preparation.workingSet.messages;
          } catch (error) {
            const failure =
              error instanceof ContextLifecycleError
                ? error
                : new ContextLifecycleError(
                    `Context 生命周期持久化失败：${error instanceof Error ? error.message : String(error)}`,
                    "budget_exhausted",
                    "context_budget_exhausted",
                  );
            recordContextFailure(failure, messages.length);
            return messages;
          }
        },
        beforeToolCall: async (
          driverContext: AgentDriverBeforeToolCallContext,
          signal?: AbortSignal,
        ) => {
          const context = {
            ...driverContext,
            toolCall: {
              ...driverContext.toolCall,
              args: bindMcpArguments(
                agentName,
                driverContext.toolCall.tool,
                driverContext.toolCall.args,
              ),
            },
          };
          const lifecycleIdentity = toolCallIdentity(agentName, stepId, context.toolCall.callId);
          const callKey = toolCapabilityCallKey(agentName, stepId, context.toolCall.callId);
          checkDiscoveryCall(context.toolCall.tool, context.toolCall.callId);
          const argumentsFingerprint = fingerprintEffectReceiptValue(context.toolCall.args);
          const replayCandidateIndex = toolReplayCandidates.findIndex(
            (candidate) =>
              candidate.agent === agentName &&
              candidate.stepId === stepId &&
              candidate.tool === context.toolCall.tool &&
              candidate.argumentsFingerprint === argumentsFingerprint,
          );
          if (replayCandidateIndex >= 0) {
            const candidate = toolReplayCandidates.splice(replayCandidateIndex, 1)[0]!;
            const nextReceiptId = receiptId(runId, stepId, context.toolCall.callId);
            emit({
              type: "tool_attempt",
              attemptId: `${nextReceiptId}:attempt:${candidate.attempt}`,
              previousReceiptId: candidate.previousReceiptId,
              attempt: candidate.attempt,
              agent: agentName,
              tool: context.toolCall.tool,
              callId: context.toolCall.callId,
              ...(stepId ? { stepId } : {}),
              argumentsFingerprint,
            });
            await journal.flush("critical");
          }
          const existingCapability = capabilityByCallId.get(callKey);
          if (existingCapability && existingCapability.tool !== context.toolCall.tool) {
            capabilityFailure = new CoreMindError(
              "tool_capability_conflict",
              `Call ${agentName}/${stepId ?? "-"}/${context.toolCall.callId} 从 ${existingCapability.tool} 变更为 ${context.toolCall.tool}，Tool Capability 不可变`,
            );
            emit({ type: "error", message: capabilityFailure.message, fatal: true });
            return { block: true, reason: capabilityFailure.message };
          }
          await toolExecutionEngine.recordCall({
            ...lifecycleIdentity,
            tool: context.toolCall.tool,
          });
          let capability = existingCapability?.capability;
          if (!existingCapability) {
            capability =
              executionCapabilities.get(context.toolCall.tool) ??
              resolveToolCapability({ tool: context.toolCall.tool });
            capabilityByCallId.set(callKey, {
              tool: context.toolCall.tool,
              capability,
            });
            emit({
              type: "capability_resolved",
              agent: agentName,
              tool: context.toolCall.tool,
              callId: context.toolCall.callId,
              ...(stepId ? { stepId } : {}),
              capability,
              recoveryDisposition: recoveryDispositionFor(capability),
            });
          }
          if (!capability) {
            throw new CoreMindError(
              "tool_capability_conflict",
              `Call ${context.toolCall.callId} 缺少已解析 Tool Capability`,
            );
          }
          const resolvedCapability = capability;
          await toolExecutionEngine.advance(lifecycleIdentity, {
            phase: "capability_resolved",
            status: "completed",
            result: { recoveryDisposition: recoveryDispositionFor(resolvedCapability) },
          });
          const repeatWriteReason = "同一工具和参数的写入效果尚未确认，已拒绝再次执行";
          const hasUnresolvedWrite = (): boolean => {
            if (resolvedCapability.effect === "none" || resolvedCapability.replay !== "unsafe")
              return false;
            for (let index = collected.length - 1; index >= 0; index--) {
              const previous = collected[index];
              if (
                previous?.type === "effect_receipt" &&
                previous.tool === context.toolCall.tool &&
                previous.status !== "not_started" &&
                previous.binding?.argumentsFingerprint === argumentsFingerprint
              ) {
                return previous.status === "started" || previous.status === "unknown";
              }
            }
            return false;
          };
          if (hasUnresolvedWrite()) {
            await toolExecutionEngine.blockBeforeExecution(lifecycleIdentity, repeatWriteReason);
            return { block: true, reason: repeatWriteReason };
          }
          const registeredCall = activeRunContext.toolCall(
            agentName,
            context.toolCall.callId as CallId,
            stepId as StepId | undefined,
          );
          const turnId = registeredCall?.turnId;
          if (context.toolCall.tool === DELEGATION_DISPOSITION_TOOL_NAME && turnId) {
            delegationDispositionTurns.add(turnId);
          } else {
            const gate = activeRunContext.currentChildRuns()?.continuationGate();
            const linkedRedelegation =
              gate?.status === "redelegation_required" &&
              context.toolCall.tool === DELEGATION_TOOL_NAME &&
              (() => {
                try {
                  return (
                    parseDelegationToolArgs(context.toolCall.args).recoveryOf === gate.delegationId
                  );
                } catch {
                  return false;
                }
              })();
            const blockedByDisposition =
              (turnId !== undefined && delegationDispositionTurns.has(turnId)) ||
              gate?.status === "disposition_required" ||
              gate?.status === "propagate_terminal" ||
              (gate?.status === "redelegation_required" && !linkedRedelegation);
            if (blockedByDisposition) {
              delegationDispositionFailure = new CoreMindError(
                "delegation_disposition_required",
                gate?.status === "redelegation_required"
                  ? `DelegationId ${gate.delegationId} 必须先通过带 recoveryOf 的新 delegate 建立关联尝试`
                  : "Child Run 尚未满足自动接受条件且未完成持久处置，已阻断同批或后续工具调用",
              );
              await toolExecutionEngine.blockBeforeExecution(
                lifecycleIdentity,
                delegationDispositionFailure.message,
              );
              emit({
                type: "policy_denied",
                agent: agentName,
                tool: context.toolCall.tool,
                reason: delegationDispositionFailure.message,
              });
              return {
                block: true,
                reason: delegationDispositionFailure.message,
                terminate: true,
              };
            }
          }
          if (deniedAgents.has(executionId!)) {
            const reason = "同一工具批次已有请求被拒绝";
            await toolExecutionEngine.blockBeforeExecution(lifecycleIdentity, reason);
            return { block: true, reason, terminate: true };
          }
          const blockedByBudget = budget.beforeToolCall();
          if (blockedByBudget) {
            await toolExecutionEngine.blockBeforeExecution(
              lifecycleIdentity,
              blockedByBudget.reason ?? "工具调用预算已阻断 Call",
            );
            return blockedByBudget;
          }
          let authorizationArgs = context.toolCall.args;
          let delegationInputFingerprint: string | undefined;
          if (context.toolCall.tool === DELEGATION_TOOL_NAME) {
            try {
              const prepared = await this.prepareConfiguredDelegationRequest(
                agentName,
                context.toolCall.args,
                context.toolCall.callId as CallId,
              );
              authorizationArgs = this.canonicalDelegationApprovalArgs(prepared.request);
              delegationInputFingerprint = childRunInputFingerprint(prepared.request);
            } catch (error) {
              delegationPolicyFailure =
                error instanceof CoreMindError
                  ? error
                  : new CoreMindError(
                      "child_run_policy_escalation",
                      error instanceof Error ? error.message : String(error),
                    );
              await toolExecutionEngine.advance(lifecycleIdentity, {
                phase: "policy_resolved",
                status: "completed",
                result: { authorizationState: "denied" },
              });
              await toolExecutionEngine.advance(lifecycleIdentity, {
                phase: "approval_resolved",
                status: "skipped",
                reason: "Delegation authority 硬边界在审批前拒绝 Call",
              });
              await toolExecutionEngine.blockBeforeExecution(
                lifecycleIdentity,
                delegationPolicyFailure.message,
              );
              emit({
                type: "policy_denied",
                agent: agentName,
                tool: context.toolCall.tool,
                reason: delegationPolicyFailure.message,
              });
              emit({ type: "error", message: delegationPolicyFailure.message, fatal: true });
              return { block: true, reason: delegationPolicyFailure.message, terminate: true };
            }
          }
          const decision = await policy.authorize(
            agentName,
            context.toolCall.tool,
            authorizationArgs,
            resolvedCapability,
            executionEffects.get(context.toolCall.tool),
            delegationInputFingerprint,
            { callId: context.toolCall.callId, ...(stepId ? { stepId } : {}), signal },
          );
          signal?.throwIfAborted();
          await toolExecutionEngine.advance(lifecycleIdentity, {
            phase: "policy_resolved",
            status: "completed",
            result: {
              authorizationState: decision.allowed
                ? decision.approvedBy === "user"
                  ? "approved"
                  : "allowed"
                : "denied",
            },
          });
          if (!decision.allowed) {
            await toolExecutionEngine.advance(
              lifecycleIdentity,
              decision.approvalId
                ? { phase: "approval_resolved", status: "completed" }
                : {
                    phase: "approval_resolved",
                    status: "skipped",
                    reason: "Policy 在审批前拒绝 Call",
                  },
            );
            if (decision.approvalId) {
              try {
                await journal.flush();
              } catch (error) {
                checkpointFailure = durabilityFailure(error);
                await toolExecutionEngine.blockBeforeExecution(
                  lifecycleIdentity,
                  checkpointFailure.message,
                );
                emit({ type: "error", message: checkpointFailure.message, fatal: true });
                return { block: true, reason: checkpointFailure.message, terminate: true };
              }
            }
            await toolExecutionEngine.blockBeforeExecution(lifecycleIdentity, decision.reason);
            deniedAgents.add(executionId!);
            emit({
              type: "policy_denied",
              agent: agentName,
              tool: context.toolCall.tool,
              reason: decision.reason,
            });
            return { block: true, reason: decision.reason, terminate: true };
          }
          await toolExecutionEngine.advance(
            lifecycleIdentity,
            decision.approvedBy === "user"
              ? { phase: "approval_resolved", status: "completed" }
              : {
                  phase: "approval_resolved",
                  status: "skipped",
                  reason: decision.reason,
                },
          );
          if (decision.approvedBy === "user") {
            try {
              await journal.flush();
            } catch (error) {
              checkpointFailure = durabilityFailure(error);
              await toolExecutionEngine.blockBeforeExecution(
                lifecycleIdentity,
                checkpointFailure.message,
              );
              emit({ type: "error", message: checkpointFailure.message, fatal: true });
              return { block: true, reason: checkpointFailure.message, terminate: true };
            }
          }
          const extensionDecision = await dispatchLifecycle("before-tool", {
            runId,
            agent: agentName,
            stepId,
            tool: context.toolCall.tool,
            callId: context.toolCall.callId,
            args: context.toolCall.args,
            approvalAllowed: true,
          });
          if (extensionDecision?.denied) {
            deniedAgents.add(executionId!);
            const reason = extensionDecision.denied.reason;
            emit({
              type: "policy_denied",
              agent: agentName,
              tool: context.toolCall.tool,
              reason,
            });
            await toolExecutionEngine.blockBeforeExecution(lifecycleIdentity, reason);
            return { block: true, reason, terminate: true };
          }
          if (delegationInputFingerprint) {
            runContextFor(this).recordDelegationApproval(
              agentName,
              context.toolCall.callId as CallId,
              delegationInputFingerprint,
            );
          }
          if (resolvedCapability.concurrency === "parallel") {
            await toolExecutionEngine.advance(lifecycleIdentity, {
              phase: "lease_acquired",
              status: "skipped",
              reason: "该工具声明允许并行执行，不需要 Workspace Lease",
            });
          } else {
            try {
              const lease = await workspaceLeaseService.acquire({
                workspaceRoot: this.options.cwd ?? process.cwd(),
                lane: resolvedCapability.concurrency,
                owner: { runId, callId: context.toolCall.callId },
              });
              workspaceLeaseByCall.set(
                toolCapabilityCallKey(agentName, stepId, context.toolCall.callId),
                {
                  lease,
                  identity: lifecycleIdentity,
                },
              );
              emit({
                type: "workspace_lease",
                status: "acquired",
                canonicalRoot: lease.canonicalRoot,
                lane: lease.lane,
                owner: {
                  runId: lease.owner.runId,
                  callId: lease.owner.callId,
                  pid: lease.owner.pid,
                },
                agent: agentName,
                callId: context.toolCall.callId,
                ...(stepId ? { stepId } : {}),
              });
              await journal.flush(leaseFlushDurability);
              await toolExecutionEngine.advance(lifecycleIdentity, {
                phase: "lease_acquired",
                status: "completed",
              });
            } catch (error) {
              const callKey = toolCapabilityCallKey(agentName, stepId, context.toolCall.callId);
              const held = workspaceLeaseByCall.get(callKey);
              if (held) {
                await rollbackWorkspaceLease(lifecycleIdentity).catch(() => undefined);
              }
              let leaseFailure =
                error instanceof CoreMindError
                  ? error
                  : new CoreMindError(
                      "workspace_lease_invalid",
                      error instanceof Error ? error.message : String(error),
                    );
              if (leaseFailure.code === "workspace_lease_recovery_required") {
                const inspection = await workspaceLeaseService.inspect(
                  this.options.cwd ?? process.cwd(),
                );
                if (inspection.state === "recovery_required" && inspection.owner) {
                  emit({
                    type: "workspace_lease",
                    status: "recovery_required",
                    canonicalRoot: inspection.canonicalRoot,
                    lane: resolvedCapability.concurrency,
                    owner: {
                      runId: inspection.owner.runId,
                      callId: inspection.owner.callId,
                      pid: inspection.owner.pid,
                    },
                    agent: agentName,
                    callId: context.toolCall.callId,
                    ...(stepId ? { stepId } : {}),
                  });
                  try {
                    await journal.flush("critical");
                  } catch (durabilityError) {
                    leaseFailure = durabilityFailure(durabilityError);
                  }
                }
              }
              checkpointFailure = leaseFailure;
              await toolExecutionEngine.blockBeforeExecution(
                lifecycleIdentity,
                checkpointFailure.message,
              );
              emit({ type: "error", message: checkpointFailure.message, fatal: true });
              return { block: true, reason: checkpointFailure.message, terminate: true };
            }
          }
          try {
            const idempotencyKey = receiptId(runId, stepId, context.toolCall.callId);
            const checkpoints = await checkpointManager.captureAll(
              context.toolCall.tool,
              context.toolCall.args,
              {
                operationId: operation.snapshot().operationId,
                toolCallId: context.toolCall.callId,
                idempotencyKey,
                capability: resolvedCapability,
                pathFields: executionEffects.get(context.toolCall.tool)?.pathFields,
              },
            );
            if (checkpoints.length > 0) {
              checkpointByCallId.set(
                callKey,
                checkpoints.map((checkpoint) => checkpoint.checkpointId),
              );
              for (const checkpoint of checkpoints) {
                await journal.appendFact("checkpoint", checkpoint, { durability: "critical" });
                emit({
                  type: "checkpoint_created",
                  checkpointId: checkpoint.checkpointId,
                  tool: checkpoint.tool,
                  callId: context.toolCall.callId,
                  idempotencyKey,
                  targetPath: checkpoint.targetPath,
                  reversible: checkpoint.reversible,
                });
              }
              await journal.flush();
              await toolExecutionEngine.advance(lifecycleIdentity, {
                phase: "checkpoint_durable",
                status: "completed",
              });
            } else {
              await toolExecutionEngine.advance(lifecycleIdentity, {
                phase: "checkpoint_durable",
                status: "skipped",
                reason: "Tool Capability 不要求 Workspace Checkpoint",
              });
            }
          } catch (error) {
            checkpointFailure =
              error instanceof CoreMindError
                ? error
                : new CoreMindError(
                    "checkpoint_failed",
                    error instanceof Error ? error.message : String(error),
                  );
            await toolExecutionEngine.advance(lifecycleIdentity, {
              phase: "checkpoint_durable",
              status: "failed",
              reason: checkpointFailure.message,
            });
            await toolExecutionEngine.blockBeforeExecution(
              lifecycleIdentity,
              checkpointFailure.message,
            );
            emit({ type: "error", message: checkpointFailure.message, fatal: true });
            await rollbackWorkspaceLease(lifecycleIdentity);
            return { block: true, reason: checkpointFailure.message };
          }
          try {
            checkDiscoveryCall(context.toolCall.tool, context.toolCall.callId);
          } catch (error) {
            capabilityFailure = normalizeExecutionError(error);
            await toolExecutionEngine.blockBeforeExecution(
              lifecycleIdentity,
              capabilityFailure.message,
            );
            await rollbackWorkspaceLease(lifecycleIdentity);
            return { block: true, reason: capabilityFailure.message };
          }
          // 异步审批间可能已有同一写入启动，发出 started 前再核对一次。
          if (hasUnresolvedWrite()) {
            await toolExecutionEngine.blockBeforeExecution(lifecycleIdentity, repeatWriteReason);
            await rollbackWorkspaceLease(lifecycleIdentity);
            return { block: true, reason: repeatWriteReason };
          }
          effectCoordinator.markStarted(stepId, context.toolCall.callId, context.toolCall.tool);
          if (resolvedCapability.durability === "critical") {
            try {
              await journal.flush();
              await toolExecutionEngine.advance(lifecycleIdentity, {
                phase: "started_durable",
                status: "completed",
                result: {
                  effectState: resolvedCapability.effect === "none" ? "not_started" : "started",
                  cleanupState: resolvedCapability.effect === "none" ? "not_needed" : "pending",
                },
              });
            } catch (error) {
              checkpointFailure = durabilityFailure(error);
              await toolExecutionEngine.advance(lifecycleIdentity, {
                phase: "started_durable",
                status: "failed",
                reason: checkpointFailure.message,
              });
              await toolExecutionEngine.blockBeforeExecution(
                lifecycleIdentity,
                checkpointFailure.message,
              );
              emit({ type: "error", message: checkpointFailure.message, fatal: true });
              await rollbackWorkspaceLease(lifecycleIdentity);
              return { block: true, reason: checkpointFailure.message };
            }
          } else {
            await toolExecutionEngine.advance(lifecycleIdentity, {
              phase: "started_durable",
              status: "skipped",
              reason: "Pure Local Read 不需要 started Durability Barrier",
            });
          }
          signal?.throwIfAborted();
          await toolExecutionEngine.advance(lifecycleIdentity, {
            phase: "executing",
            status: "completed",
          });
          return undefined;
        },
        afterToolCall: async (driverContext: AgentDriverAfterToolCallContext) => {
          const context = {
            ...driverContext,
            toolCall: {
              ...driverContext.toolCall,
              args: bindMcpArguments(
                agentName,
                driverContext.toolCall.tool,
                driverContext.toolCall.args,
              ),
            },
          };
          const lifecycleIdentity = toolCallIdentity(agentName, stepId, context.toolCall.callId);
          const capability = capabilityByCallId.get(
            toolCapabilityCallKey(agentName, stepId, context.toolCall.callId),
          )?.capability;
          await toolExecutionEngine.advance(lifecycleIdentity, {
            phase: "observed",
            status: "completed",
            result: {
              executionOutcome: context.isError ? "threw" : "returned",
              effectState:
                capability?.effect === "none"
                  ? "not_started"
                  : context.isError
                    ? "unknown"
                    : "committed",
              cleanupState: capability?.effect === "none" ? "not_needed" : "pending",
            },
          });
          const execution = createToolExecutionEvidence({
            tool: context.toolCall.tool,
            args: context.toolCall.args,
            isError: context.isError,
            result: context.result,
            durationMs: effectCoordinator.consumeDuration(stepId, context.toolCall.callId),
          });
          emit({
            type: "tool_execution_evidence",
            agent: agentName,
            tool: context.toolCall.tool,
            callId: context.toolCall.callId,
            ...(stepId ? { stepId } : {}),
            execution,
          });
          const artifact = extractArtifactRecord(context.result.details);
          if (artifact) {
            runContextFor(this).recordArtifact(artifact);
            emit({
              type: "artifact_created",
              agent: agentName,
              ...(stepId ? { stepId } : {}),
              artifactId: artifact.artifactId,
              status: artifact.status,
              sizeBytes: artifact.sizeBytes,
              relativePath: artifact.relativePath,
              sha256: artifact.sha256,
              mediaType: artifact.mediaType,
              redaction: artifact.redaction,
              tool: context.toolCall.tool,
              callId: context.toolCall.callId,
            });
          }
          const checkpointIds = checkpointByCallId.get(
            toolCapabilityCallKey(agentName, stepId, context.toolCall.callId),
          );
          const checkpointId = checkpointIds?.[0];
          checkpointByCallId.delete(
            toolCapabilityCallKey(agentName, stepId, context.toolCall.callId),
          );
          if (checkpointIds) {
            try {
              await Promise.all(
                checkpointIds.map((storedCheckpointId) =>
                  checkpointManager.markApplied(storedCheckpointId),
                ),
              );
              for (const storedCheckpointId of checkpointIds) {
                const applied = checkpointManager.records.find(
                  (candidate) => candidate.checkpointId === storedCheckpointId,
                );
                if (!applied) {
                  throw new CoreMindError(
                    "checkpoint_failed",
                    `检查点 ${storedCheckpointId} 的写后状态不存在`,
                  );
                }
                await journal.appendFact("checkpoint", applied, { durability: "critical" });
              }
              await journal.flush("critical");
            } catch (error) {
              checkpointFailure =
                error instanceof CoreMindError
                  ? error
                  : new CoreMindError(
                      "checkpoint_failed",
                      error instanceof Error ? error.message : String(error),
                    );
              emit({ type: "error", message: checkpointFailure.message, fatal: true });
            }
          }
          const budgetResult = budget.afterToolCall(context.isError);
          await dispatchLifecycle("after-tool", {
            runId,
            agent: agentName,
            stepId,
            tool: context.toolCall.tool,
            callId: context.toolCall.callId,
            isError: context.isError,
            checkpointId,
            artifactId: artifact?.artifactId,
          });
          return checkpointFailure || adapterFailures.size > 0 ? { terminate: true } : budgetResult;
        },
        shouldStopAfterTurn: () => deniedAgents.has(executionId!),
        throwIfDenied: () => {
          if (deniedAgents.has(executionId!)) {
            throw new CoreMindError(
              "loop_paused",
              stepId
                ? `步骤 ${stepId} 的工具请求未获批准`
                : `Agent ${agentName} 的工具请求未获批准`,
            );
          }
        },
        onObservation: (observation) => {
          let immediateRejection: string | undefined;
          if (
            observation.type === "tool_execution_start" &&
            discovery &&
            observation.call.tool !== DISCOVER_TOOLS_NAME
          ) {
            try {
              discovery.assertCallable(observation.call.tool);
            } catch {
              immediateRejection = "工具不在当前已声明集合";
            }
          }
          if (observation.type === "tool_execution_end" && observation.isError) {
            const call = observation.call;
            const key = toolCapabilityCallKey(agentName, stepId, call.callId);
            const binding = effectBindingByCall.get(key);
            // 已冻结真实 start，且从未准入的参数拒绝也必须形成完整的未执行收据。
            if (
              binding?.tool === call.tool &&
              !capabilityByCallId.has(key) &&
              !toolExecutionEngine.inspect(toolCallIdentity(agentName, stepId, call.callId)) &&
              !immediateToolRejections.has(key)
            ) {
              immediateRejection = "工具在执行准入前被拒绝";
            }
          }
          if (
            immediateRejection !== undefined &&
            (observation.type === "tool_execution_start" ||
              observation.type === "tool_execution_end")
          ) {
            const call = observation.call;
            const key = toolCapabilityCallKey(agentName, stepId, call.callId);
            const capability =
              executionCapabilities.get(call.tool) ?? resolveToolCapability({ tool: call.tool });
            const previous = capabilityByCallId.get(key);
            if (previous && previous.tool !== call.tool) {
              throw new CoreMindError("tool_capability_conflict", "同一 Call 不得更换工具身份");
            }
            capabilityByCallId.set(key, { tool: call.tool, capability });
            emit({
              type: "capability_resolved",
              agent: agentName,
              tool: call.tool,
              callId: call.callId,
              ...(stepId ? { stepId } : {}),
              capability,
              recoveryDisposition: recoveryDispositionFor(capability),
            });
            const identity = toolCallIdentity(agentName, stepId, call.callId);
            const reason = immediateRejection;
            const rejection = toolExecutionEngine
              .recordCall({ ...identity, tool: call.tool })
              .then(() => toolExecutionEngine.blockBeforeExecution(identity, reason));
            immediateToolRejections.set(key, rejection);
            void rejection.catch((error) => {
              lifecycleFailure = normalizeExecutionError(error);
            });
          }
          if (observation.type === "control_consumed" || observation.type === "control_discarded") {
            const state = receiptStatusOf(collected, observation.inputId);
            if (
              observation.type === "control_consumed" &&
              state === "pending" &&
              !journal.isAborted()
            ) {
              if (!observation.turnId)
                throw new CoreMindError("control_unavailable", "控制消费缺少本执行的 Turn 身份");
              emitInputEvent(
                claimInput({ inputId: observation.inputId, turnId: observation.turnId }),
              );
            } else if (
              (observation.type === "control_discarded" || journal.isAborted()) &&
              (state === "pending" || state === "claimed")
            ) {
              emitInputEvent(discardInput({ inputId: observation.inputId }));
            }
            return;
          }
          if (observation.type === "tool_execution_end") {
            const search = discovery?.observe(observation);
            if (search)
              discoverySearchesByCall.set(
                toolCapabilityCallKey(agentName, stepId, observation.call.callId),
                { fact: search, durable: durableSearches },
              );
            const fact = skillExecution?.observe(observation);
            if (fact)
              skillLoadsByCall.set(
                toolCapabilityCallKey(agentName, stepId, observation.call.callId),
                fact,
              );
          }
          const driver = context.agent(agentName, executionId);
          if (
            observation.type === "turn_end" &&
            "contextOverflow" in observation &&
            observation.contextOverflow
          ) {
            recordContextFailure(
              new ContextLifecycleError(
                `Provider 报告 ${agentModel.provider}/${agentModel.id} 超出 Context 窗口；相同请求不会重试`,
                "provider_overflow",
                "context_budget_exhausted",
              ),
              driver?.messages().length ?? 0,
            );
          }
          if (budget.observeAgentEvent(observation)) driver?.abort();
        },
      };
      if (discoveryEnabled) {
        const capability = resolveToolCapability({
          tool: DISCOVER_TOOLS_NAME,
          source: "registered",
          declaration: {
            effect: "none",
            replay: "safe",
            concurrency: "parallel",
            checkpoint: "none",
            durability: "critical",
          },
        });
        executionEffects.set(DISCOVER_TOOLS_NAME, { operations: ["read"], reversible: true });
        executionCapabilities.set(DISCOVER_TOOLS_NAME, capability);
        harness.discoveryTool = adaptCoreMindTool({
          ...structuredClone(TOOL_DISCOVERY_DECLARATION),
          effect: { operations: ["read"], reversible: true },
          capability,
          execute: async (args, call) => {
            if (!discovery) throw new CoreMindError("invalid_tool", "工具目录尚未就绪");
            const result = discovery.search(call.callId, args, call.signal);
            return { text: (result.content[0] as { text: string }).text, details: result.details };
          },
        });
        harness.registerToolSource = (name, source) =>
          toolSources.set(name, {
            exposure: source?.exposure ?? "direct",
            sourceIdentity: fingerprintEffectReceiptValue(source ?? { source: "host", name }),
          });
        harness.registerDeclarationCatalog = (entries) => {
          const continuation = !discovery
            ? discoveryContinuations.find(
                (owner) =>
                  owner.agent === agentName &&
                  owner.stepId === stepId &&
                  !consumedDiscoveryContinuations.has(owner.executionId),
              )
            : undefined;
          if (continuation) consumedDiscoveryContinuations.add(continuation.executionId);
          const owner = continuation ?? {
            runId,
            agent: agentName,
            executionId: discovery ? randomUUID() : executionId!,
            ...(stepId ? { stepId } : {}),
          };
          const catalog = entries
            .filter((entry) => entry.name !== DISCOVER_TOOLS_NAME)
            .filter((entry) =>
              policy.allowsDeclaration(
                entry.name,
                executionCapabilities.get(entry.name) ??
                  resolveToolCapability({ tool: entry.name }),
              ),
            )
            .map((entry) => ({
              ...entry,
              declaration: entry.declaration as Readonly<Record<string, unknown>>,
              ...(toolSources.get(entry.name) ?? {
                exposure: "direct" as const,
                sourceIdentity: fingerprintEffectReceiptValue({ source: "host", name: entry.name }),
              }),
              effect: executionEffects.get(entry.name)!,
              capability: executionCapabilities.get(entry.name)!,
            }));
          if (discovery) durableSearches.length = 0;
          discovery = new ToolDiscoveryExecution({
            owner,
            entries: catalog,
            restored: continuation ? restoreToolDiscovery(resumeRecords!, owner) : undefined,
          });
          for (const [id, previous] of liveDiscoveryExecutions) {
            if (
              previous.catalog.owner.agent === agentName &&
              previous.catalog.owner.stepId === stepId
            )
              liveDiscoveryExecutions.delete(id);
          }
          liveDiscoveryExecutions.set(executionId!, discovery);
          providerRequestOrdinal =
            resumePlan?.previousTrace.filter(
              (entry) =>
                entry.event.type === "provider_request" &&
                entry.event.toolDiscovery?.catalogFingerprint === discovery!.catalog.fingerprint,
            ).length ?? 0;
          for (const source of withdrawnSources.keys()) discovery.withdraw(source);
          initialDiscovery = discovery.prepare([]);
          return adapterSelection(initialDiscovery?.selection ?? discovery.current!);
        };
        harness.prepareRequest = async (prepare, signal) => {
          while (lifecycleFinalizers.size > 0)
            await Promise.allSettled([...lifecycleFinalizers.values()]);
          if (lifecycleFailure) throw lifecycleFailure;
          signal?.throwIfAborted();
          await journal.flush("critical");
          const prepared = initialDiscovery ?? discovery!.prepare(durableSearches);
          if (!prepared) return undefined;
          const selection = adapterSelection(prepared.selection);
          const contract = prepare(selection);
          const generation = { prepared } as {
            prepared: ToolDiscoveryPrepared;
            receipt?: Promise<FactDurabilityReceipt>;
          };
          discoveryGenerations.set(prepared.selection.fingerprint, generation);
          try {
            emit({
              type: "context_prefix",
              agent: agentName,
              fingerprint: createHash("sha256").update(contract.stablePrefix, "utf8").digest("hex"),
              toolDiscovery: discoverySummary(prepared.selection),
            });
            if (!generation.receipt)
              throw new CoreMindError("fact_ledger_poisoned", "声明事实未获准持久化");
            const receipt = await generation.receipt;
            signal?.throwIfAborted();
            if (journal.isAborted()) throw new CoreMindError("aborted", "声明发布前 Run 已取消");
            discovery!.commit(prepared, receipt);
            initialDiscovery = undefined;
            return selection;
          } finally {
            discoveryGenerations.delete(prepared.selection.fingerprint);
          }
        };
      }
      harness.onPromptCompleted = () => liveDiscoveryExecutions.delete(executionId!);
      if (mcpRun) {
        const mcpHostOperations = new Set<string>();
        let installedNames: string[] = [];
        harness.prepareMcpTools = async (signal) => {
          const prepared = await mcpRun.prepare({
            agentName,
            executionId: executionId!,
            signal,
            reservedToolNames: [...executionCapabilities.keys()],
            onToolsChanged: (sourceIdentity) => {
              withdrawnSources.set(sourceIdentity, (withdrawnSources.get(sourceIdentity) ?? 0) + 1);
              discovery?.withdraw(sourceIdentity);
            },
            executeHost: async (operation: McpHostOperation) => {
              if (
                executionCapabilities.has(operation.name) &&
                !mcpHostOperations.has(operation.name)
              ) {
                throw new CoreMindError("invalid_tool", "本地服务准备操作与已有工具重名");
              }
              mcpHostOperations.add(operation.name);
              executionEffects.set(operation.name, operation.effect);
              executionCapabilities.set(
                operation.name,
                resolveToolCapability({
                  tool: operation.name,
                  source: "registered",
                  declaration: operation.capability,
                }),
              );
              const call = { callId: randomUUID(), tool: operation.name, args: operation.args };
              mcpHostCalls.set(call.callId, call.tool);
              try {
                const callKey = toolCapabilityCallKey(agentName, stepId, call.callId);
                const turnId = randomUUID();
                emit({
                  type: "tool_call",
                  agent: agentName,
                  ...call,
                  ...(stepId ? { stepId } : {}),
                  turnId,
                });
                const blocked = await harness.beforeToolCall!({ toolCall: call }, signal);
                if (blocked?.block) {
                  emit({
                    type: "tool_result",
                    agent: agentName,
                    tool: call.tool,
                    callId: call.callId,
                    isError: true,
                    ...(stepId ? { stepId } : {}),
                    turnId,
                  });
                  await lifecycleFinalizers.get(callKey);
                  if (checkpointFailure) throw checkpointFailure;
                  harness.throwIfDenied?.();
                  throw new CoreMindError(
                    "tool_execution_failed",
                    blocked.reason ?? "本地服务准备未获准",
                  );
                }
                let output: Awaited<ReturnType<McpHostOperation["invoke"]>> | undefined;
                let failure: unknown;
                let result: AgentDriverToolResult = {
                  content: [{ type: "text", text: "本地服务准备失败" }],
                  details: { mcp: { operation: operation.name } },
                };
                try {
                  result = await harness.executeTool!({
                    call,
                    signal,
                    invoke: async () => {
                      output = await operation.invoke();
                      return {
                        content: [{ type: "text", text: output.text }],
                        details: output.details,
                      };
                    },
                  });
                } catch (error) {
                  failure = error;
                }
                let isError = failure !== undefined || output?.isError === true;
                try {
                  await harness.afterToolCall!({ toolCall: call, result, isError }, signal);
                } catch (error) {
                  failure ??= error;
                  isError = true;
                } finally {
                  emit({
                    type: "tool_result",
                    agent: agentName,
                    tool: call.tool,
                    callId: call.callId,
                    isError,
                    ...(stepId ? { stepId } : {}),
                    turnId,
                  });
                  await lifecycleFinalizers.get(callKey);
                }
                if (failure) throw failure;
                if (lifecycleFailure) throw lifecycleFailure;
                if (checkpointFailure) throw checkpointFailure;
                budget.throwIfExceeded();
                if (!output || output.isError)
                  throw new CoreMindError("tool_execution_failed", "本地服务准备失败");
                return output;
              } finally {
                mcpHostCalls.delete(call.callId);
              }
            },
          });
          return install(prepared);
        };
        harness.refreshMcpTools = async () => {
          if (withdrawnSources.size === 0) return undefined;
          while (lifecycleFinalizers.size > 0)
            await Promise.allSettled([...lifecycleFinalizers.values()]);
          if (lifecycleFailure) throw lifecycleFailure;
          const priorFailure = selectedAdapterFailure();
          if (priorFailure) throw priorFailure;
          harness.throwIfDenied?.();
          const pending = [...withdrawnSources];
          const refreshed = await mcpRun.refresh(executionId!);
          if (!refreshed) return undefined;
          const previousNames = installedNames;
          const tools = install(refreshed);
          for (const [source, version] of pending)
            if (withdrawnSources.get(source) === version) withdrawnSources.delete(source);
          return { previousNames, tools };
        };
        const install = (prepared: PreparedMcpTool[]) => {
          for (const tool of prepared) {
            const { definition, authorization } = tool;
            toolSources.set(definition.name, {
              exposure: tool.exposure ?? "direct",
              sourceIdentity: String(authorization.serverIdentity),
            });
            const key = JSON.stringify([agentName, definition.name]);
            const previous = mcpAuthorizations.get(key);
            if (
              previous &&
              fingerprintEffectReceiptValue(previous) !==
                fingerprintEffectReceiptValue(authorization)
            ) {
              throw new CoreMindError(
                "tool_capability_conflict",
                "本 Run 的本地工具授权身份发生变化",
              );
            }
            mcpAuthorizations.set(key, authorization);
            executionEffects.set(definition.name, {
              ...definition.effect,
              ...(definition.effect.pathFields
                ? { pathFields: definition.effect.pathFields.map((field) => `arguments.${field}`) }
                : {}),
              ...(definition.effect.urlFields
                ? { urlFields: definition.effect.urlFields.map((field) => `arguments.${field}`) }
                : {}),
            });
            executionCapabilities.set(
              definition.name,
              resolveToolCapability({
                tool: definition.name,
                source: "registered",
                declaration: definition.capability!,
              }),
            );
          }
          installedNames = prepared.map(({ definition }) => definition.name);
          return prepared.map(({ definition }) => adaptCoreMindTool(definition));
        };
      }
      return harness;
    });

    let outputs = new Map<string, StepOutput>();
    let transcript = "";
    let terminalError: unknown;
    let loopSnapshot = resumePlan?.loopSnapshot;
    let activeLoopRunner: LoopRunner | undefined;
    try {
      ({ outputs, transcript } = await this.runWithGuard(
        limits.runTimeoutMs,
        journal,
        () => knownTurnIdsFrom(collected),
        async () => {
          if (deferredTerminalError) {
            const childRuns = context.currentChildRuns();
            const gate = childRuns?.continuationGate();
            if (gate?.status === "disposition_required") {
              throw delegationDispositionRequiredError(gate.delegationId);
            }
            if (gate?.status === "redelegation_required") {
              await childRuns!.cancelPendingRedelegations(
                deferredTerminalError.code,
                `父 Run 已有待恢复终态 ${deferredTerminalError.code}，撤销尚未执行的重新委派`,
              );
            }
            throw deferredTerminalError;
          }
          if (taskProgram) {
            if (loop || this.config.workflow)
              throw new CoreMindError(
                "invalid_config",
                "精确任务调用不能替代已配置的 workflow/loop 验收",
              );
            const name = this.mainAgentName;
            await taskProgram.execute(async (stepId, tool, args) => {
              if (journal.isAborted()) throw new CoreMindError("aborted", "任务 Run 已停止");
              const completed = resumePlan?.completedSteps.get(stepId);
              if (completed) return JSON.parse(completed.output.text) as AgentDriverToolResult;
              const start = { type: "step_start" as const, stepId, kind: "task_tool" };
              budget.observeAgentEvent(start);
              budget.throwIfExceeded();
              emit(start);
              let result: AgentDriverToolResult | undefined;
              const agent = await this.createAgent(
                name,
                (event) => emit({ ...event, stepId } as CoreMindEvent),
                stepId,
                this.options.signal,
                {
                  tool,
                  args,
                  accept: (value) => {
                    result = value;
                  },
                },
              );
              if (!agent) throw new CoreMindError("unknown_agent", "任务默认 Agent 不存在");
              await agent.prompt("任务工具调用");
              await agent.waitForIdle();
              while (lifecycleFinalizers.size > 0)
                await Promise.all([...lifecycleFinalizers.values()]);
              if (lifecycleFailure) throw lifecycleFailure;
              if (checkpointFailure) throw checkpointFailure;
              const adapterFailure = selectedAdapterFailure();
              if (adapterFailure) throw adapterFailure;
              budget.throwIfExceeded();
              if (journal.isAborted() || !result)
                throw new CoreMindError("aborted", "任务调用未收敛");
              const receipts = projectEffectReceiptBindings(collected).filter(
                (item) => item.binding?.stepId === stepId,
              );
              const committed = new Set(
                receipts
                  .filter((item) => item.status === "committed")
                  .map((item) => item.idempotencyKey),
              );
              for (const event of [...collected].reverse()) {
                if (
                  event.type === "tool_attempt" &&
                  event.stepId === stepId &&
                  committed.has(receiptId(runId, stepId, event.callId))
                )
                  committed.add(event.previousReceiptId);
              }
              if (receipts.some((item) => !committed.has(item.idempotencyKey)))
                throw new CoreMindError(
                  "tool_execution_failed",
                  "任务工具存在尚未收敛的副作用回执",
                );
              // 先保存完整结果，再交给任务账本；此间崩溃由同一 Run 的整步结果恢复。
              const durable = { content: result.content, details: result.details ?? null };
              assertJsonSerializable(durable);
              const text = JSON.stringify(durable);
              emit({ type: "step_output", stepId, agent: name, text });
              emit({ type: "step_end", stepId, ok: true });
              await journal.flush("critical");
              return JSON.parse(text) as AgentDriverToolResult;
            });
            return { outputs: new Map<string, StepOutput>(), transcript: "" };
          }
          if (loop) {
            const engineeringEvidence =
              loop.verify.mode === "host" ? undefined : loop.verify.evidence;
            let retryCount =
              resumePlan?.previousTrace.filter(
                (entry) => entry.event.type === "retry" && entry.event.scope === "provider",
              ).length ?? 0;
            const runner = new LoopRunner({
              runId,
              configFingerprint,
              initialPrompt: effectiveInitialPrompt,
              loop,
              completedSteps: resumePlan?.completedSteps,
              restoredSnapshot: resumePlan?.loopSnapshot,
              emit,
              persistSnapshot: async (snapshot) => {
                loopSnapshot = snapshot;
                journal.loop(snapshot);
                await journal.flush();
              },
              verifyHost: hostVerification
                ? async (request) => {
                    if (journal.isAborted())
                      throw new CoreMindError("aborted", "验收前 Run 已中止");
                    await journal.flush("critical");
                    const decision = await hostVerification.verify(request);
                    if (journal.isAborted())
                      throw new CoreMindError("aborted", "验收期间 Run 已中止");
                    return decision;
                  }
                : undefined,
              verifyEvidence: engineeringEvidence
                ? ({ stepId, textPassed }) => {
                    const report = assessRuntimeEngineeringEvidence(
                      collected,
                      engineeringEvidence,
                      stepId,
                    );
                    emit({ type: "engineering_evidence", stepId, textPassed, ...report });
                    return report.passed;
                  }
                : undefined,
              executeStep: (request) =>
                runWithTransientRetry(
                  async () => {
                    const attemptCursor = collected.length;
                    try {
                      return await this.executeLoopStep(
                        request,
                        emit,
                        limits.stepTimeoutMs,
                        collected,
                      );
                    } catch (error) {
                      // 重起步骤会丢弃本次 Driver；已开始的委派也不能证明子任务可以重放。
                      if (
                        retryCount < limits.maxRetries &&
                        classifyRetry(error).retryable &&
                        collected
                          .slice(attemptCursor)
                          .some(
                            (event) =>
                              event.type === "effect_receipt" &&
                              event.stepId === request.stepId &&
                              event.status !== "not_started" &&
                              (event.tool === DELEGATION_TOOL_NAME ||
                                capabilityByCallId.get(
                                  toolCapabilityCallKey(event.agent!, event.stepId, event.callId!),
                                )?.capability.effect !== "none"),
                          )
                      ) {
                        const original = normalizeExecutionError(error);
                        throw new CoreMindError(
                          "unclassified_error",
                          `步骤 ${request.stepId} 已产生副作用或已开始委派，模型请求失败后须人工核对，禁止整步重试`,
                          {
                            originalCode:
                              `${original.code}: ${original.audit?.originalCode ?? original.message}`.slice(
                                0,
                                512,
                              ),
                          },
                        );
                      }
                      throw error;
                    }
                  },
                  {
                    maxRetries: Math.max(0, limits.maxRetries - retryCount),
                    signal: this.options.signal,
                    onRetry: () => {
                      retryCount += 1;
                      emit({
                        type: "retry",
                        scope: "provider",
                        attempt: retryCount,
                        stepId: request.stepId,
                      });
                    },
                  },
                ),
            });
            activeLoopRunner = runner;
            const loopResult = await runner.run();
            outputs = loopResult.outputs;
            transcript = loopResult.transcript;
            loopSnapshot = loopResult.snapshot;
            if (loopResult.error !== undefined) throw loopResult.error;
            return { outputs, transcript };
          }
          if (workflow && workflow.length > 0) {
            const orchestrator = new Orchestrator(workflow, {
              createAgent: (name, stepId, signal) =>
                this.createAgent(
                  name,
                  (event) => emit(stepId ? ({ ...event, stepId } as CoreMindEvent) : event),
                  stepId,
                  signal,
                ),
              events: emit,
              initialPrompt: effectiveInitialPrompt,
              signal: this.options.signal,
              maxSteps: limits.maxSteps,
              stepTimeoutMs: limits.stepTimeoutMs,
              maxRetries: limits.maxRetries,
              initialRetryCount:
                resumePlan?.previousTrace.filter((entry) => entry.event.type === "retry").length ??
                0,
              completedSteps: resumePlan?.completedSteps,
            });
            const workflowOutputs = await orchestrator.run();
            return { outputs: workflowOutputs, transcript: orchestrator.transcript };
          }
          // 单 agent 模式
          const name = this.config.defaultAgent ?? firstKey(this.config.agents);
          if (!name) {
            throw new CoreMindError(
              "no_agent",
              "配置中没有定义任何 agent，请至少定义一个 agents 条目",
            );
          }
          if (effectiveInitialPrompt === undefined) {
            throw new CoreMindError(
              "no_prompt",
              "未提供输入：单 agent 模式需要 --prompt 参数，或配置 workflow 步骤",
            );
          }
          const agent = await this.createAgent(name, emit);
          if (!agent) {
            throw new CoreMindError("unknown_agent", `默认 agent ${name} 不存在`);
          }
          const messageCursor = agent.messages().length;
          await agent.prompt(effectiveInitialPrompt);
          await agent.waitForIdle();
          const messages = agent.messages();
          const agentError = extractAgentError(messages);
          if (agentError) {
            throw normalizeExecutionError({
              role: "assistant",
              stopReason: "error",
              errorMessage: agentError,
            });
          }
          transcript = extractText(messages.slice(messageCursor));
          return { outputs: new Map<string, StepOutput>(), transcript };
        },
        (error) => {
          hostVerification?.interrupt(error);
          return activeLoopRunner?.interrupt(error);
        },
      ));
      if (delegationDispositionFailure) throw delegationDispositionFailure;
      if (delegationPolicyFailure) throw delegationPolicyFailure;
      if (capabilityFailure) throw capabilityFailure;
      const adapterFailure = selectedAdapterFailure();
      if (adapterFailure) throw adapterFailure;
      if (checkpointFailure) throw checkpointFailure;
      budget.throwIfExceeded();
    } catch (error) {
      terminalError =
        checkpointFailure ??
        delegationDispositionFailure ??
        delegationPolicyFailure ??
        capabilityFailure ??
        selectedAdapterFailure() ??
        error;
      try {
        if (!checkpointFailure) budget.throwIfExceeded();
      } catch (budgetError) {
        if (
          !(terminalError instanceof CoreMindError && terminalError.code === "unclassified_error")
        ) {
          terminalError = budgetError;
        }
      }
      // step_timeout / budget_exceeded 与 Abort 共用准入机制（规格 03 §1）：
      // 终止确定后设置分界点，拦截其后的迟到终态事实
      const code = terminalError instanceof CoreMindError ? terminalError.code : undefined;
      if (!journal.isAborted() && (code === "step_timeout" || code === "budget_exceeded")) {
        journal.markAborted(knownTurnIdsFrom(collected));
      }
      if (
        code === "aborted" ||
        code === "run_timeout" ||
        code === "step_timeout" ||
        code === "budget_exceeded"
      ) {
        try {
          await toolExecutionEngine.settleInterrupted(
            code === "run_timeout" || code === "step_timeout" ? "timed_out" : "aborted",
            `Run 以 ${code} 终止`,
          );
        } catch (lifecycleError) {
          lifecycleFailure =
            lifecycleError instanceof CoreMindError
              ? lifecycleError
              : new CoreMindError(
                  "tool_lifecycle_invalid",
                  lifecycleError instanceof Error ? lifecycleError.message : String(lifecycleError),
                );
        }
      }
    } finally {
      modelRequestsOpen = false;
      hostVerification?.interrupt(new CoreMindError("run_already_finished", "Run 已结束验收等待"));
      context.setHarnessFactory(undefined);
    }

    let sessionFile: string | undefined;
    let sessionPersisted = false;
    if (terminalError === undefined && this.config.session?.enabled && this.options.sessionId) {
      try {
        sessionFile = await this.persistSession();
        sessionPersisted = true;
        const session = context.sessionHandle();
        const remainingMs =
          limits.runTimeoutMs > 0
            ? Math.floor(limits.runTimeoutMs - (performance.now() - started))
            : 0;
        if (this.options.signal?.aborted || journal.isAborted()) {
          journal.markAborted(knownTurnIdsFrom(collected));
          this.abortAll();
          throw new CoreMindError("aborted", "会话维护前运行已取消");
        }
        if (
          session &&
          this.config.session.compact &&
          !this.options.signal?.aborted &&
          (limits.runTimeoutMs === 0 || remainingMs > 0)
        ) {
          await this.runWithGuard(
            remainingMs,
            journal,
            () => knownTurnIdsFrom(collected),
            async () => {
              const activity = this.executionEnvironment.beginActivity({
                id: `session-maintenance:${runId}`,
                kind: "network",
              });
              const signal = this.options.signal
                ? AbortSignal.any([activity.signal, this.options.signal])
                : activity.signal;
              try {
                await compactSessionInRun({
                  runId,
                  agent: this.mainAgentName,
                  session,
                  models: this.providerRuntime.models,
                  model: this.agentModels.get(this.mainAgentName) ?? this.providerRuntime.model,
                  apiKeyOverride: this.providerRuntime.apiKeyOverride,
                  budget,
                  journal,
                  signal,
                  emit,
                });
              } finally {
                activity.settle();
              }
            },
          );
        } else if (session && this.config.session.compact) {
          await session.appendMaintenanceRecord({
            runId,
            status: "skipped",
            reason: "deadline_exhausted",
          });
        }
      } catch (error) {
        terminalError = error;
      }
    }

    while (lifecycleFinalizers.size > 0) {
      await Promise.allSettled([...lifecycleFinalizers.values()]);
    }
    if (
      lifecycleFailure &&
      (terminalError === undefined ||
        (terminalError instanceof CoreMindError && terminalError.code === "agent_failed"))
    ) {
      terminalError = lifecycleFailure;
    }

    // 静止等待（规格 03 §5）：runWithGuard 收尾路径调用，等所有 agent 真正 idle、
    // pending 工具结束、journal 落盘队列清空；超时记录 quiescence_timeout 事件不改变终态
    await context.currentControlInbox()?.sealForTerminal();
    await context.currentChildRuns()?.sealForTerminal();
    for (const name of this.agentConfigs.keys()) {
      for (const driver of context.agentsNamed(name)) driver.clearQueuedControls();
    }
    try {
      await mcpRun?.close();
    } catch {
      const failure = new CoreMindError(
        "environment_terminate_failed",
        "本 Run 的本地服务未能完成资源回收",
      );
      terminalError ??= failure;
      emit({ type: "error", message: failure.message, fatal: true });
    }
    const runtimeQuiescent = await this.waitForQuiescence(DEFAULT_QUIESCENCE_TIMEOUT_MS);
    let delegationGate = context.currentChildRuns()?.continuationGate();
    const environmentTerminationError = context.environmentTerminationError();
    if (environmentTerminationError) {
      terminalError = new CoreMindError(
        "environment_terminate_failed",
        environmentTerminationError instanceof Error
          ? environmentTerminationError.message
          : String(environmentTerminationError),
      );
    }
    const childRunsNotQuiescent =
      !runtimeQuiescent &&
      context.currentChildRuns() !== undefined &&
      !context.currentChildRuns()?.isExecutionQuiescent();
    if (childRunsNotQuiescent) {
      terminalError ??= new CoreMindError(
        "child_run_not_quiescent",
        "Runtime 的 Child Run 未完成取消、清理与结构化 join，不能形成父级终态",
      );
    }
    if (!runtimeQuiescent && workspaceLeaseByCall.size > 0) {
      terminalError ??= new CoreMindError(
        "workspace_lease_not_quiescent",
        "Runtime 未达到静止条件，Workspace Lease 保持占用并等待恢复审计",
      );
    } else {
      for (const { identity } of [...workspaceLeaseByCall.values()]) {
        try {
          await releaseWorkspaceLease(identity);
        } catch (error) {
          terminalError ??=
            error instanceof CoreMindError
              ? error
              : new CoreMindError(
                  "workspace_lease_not_quiescent",
                  error instanceof Error ? error.message : String(error),
                );
        }
      }
    }
    if (terminalError === undefined && delegationGate?.status === "propagate_terminal") {
      terminalError = propagatedChildRunError(delegationGate.result);
    }
    if (terminalError !== undefined && context.currentChildRuns()) {
      try {
        delegationGate = await cancelPendingRedelegationsBeforeTerminal(
          context.currentChildRuns(),
          terminalError,
        );
      } catch (error) {
        terminalError = error;
      }
    }
    if (
      delegationGate?.status === "disposition_required" ||
      delegationGate?.status === "redelegation_required"
    ) {
      if (terminalError !== undefined) {
        const normalized = normalizeExecutionError(terminalError);
        if (normalized.code !== "delegation_disposition_required") {
          deferredTerminalError ??= normalized;
        }
      }
      terminalError = delegationDispositionRequiredError(delegationGate.delegationId);
    } else if (terminalError === undefined && deferredTerminalError) {
      terminalError = deferredTerminalError;
    }

    // D-4 方案 A：abort 后也写会话树（只写已确认部分，竞态赢家文本丢弃）；
    // 审批拒绝等 paused（loop_paused）是可在用户处置后继续的暂停态，同样应落盘已确认部分，
    // 使持久事实可重建该 Run 的请求（规格 01 §2 请求重建契约的适用范围）
    const terminalCode = terminalError instanceof CoreMindError ? terminalError.code : undefined;
    context.setSessionPersistPaused(terminalCode === "loop_paused");
    if (
      !sessionPersisted &&
      (terminalError === undefined || journal.isAborted() || context.shouldTrimRejectedTrail())
    ) {
      try {
        sessionFile = await this.persistSession();
      } catch (error) {
        terminalError = error;
      }
    }
    const allMessages = [...this.collectMessages().values()].flat();
    // transcript 回退（方案 A）：仅 abort 未生效且存在终态错误时允许回捞；
    // abort 生效后以已确认事实为准，不回捞竞态赢家文本（规格 03 §3）
    if (terminalError !== undefined && transcript.length === 0 && !journal.isAborted()) {
      transcript = extractText(allMessages);
    }
    transcript = redactSensitiveText(transcript);
    try {
      await journal.flush();
    } catch (error) {
      terminalError = durabilityFailure(error);
    }
    if (ownership) {
      try {
        await releaseRunSession(ownership, context);
      } catch (error) {
        terminalError = error;
      }
    }
    const metrics = analyzeRunMetrics(
      collected,
      allMessages,
      performance.now() - started,
      transcript.length,
      journal.rejectedAfterAbort(),
    );
    let outcome = new RunTerminalizer().terminalize(
      collected.slice(terminalEventCursor),
      terminalError,
    );
    if (outcome.status !== "paused") {
      try {
        await context.currentControlInbox()?.rejectPendingInputs();
      } catch (error) {
        terminalError = durabilityFailure(error);
        outcome = new RunTerminalizer().terminalize(
          collected.slice(terminalEventCursor),
          terminalError,
        );
      }
    }
    for (const [id, state] of foldInputReceipts(collected)) {
      if (!isControlInputId(id)) continue;
      if (state === "claimed" && outcome.status === "succeeded")
        emitInputEvent(completeInput({ inputId: id }));
      else if (outcome.status !== "paused" && (state === "pending" || state === "claimed"))
        emitInputEvent(discardInput({ inputId: id }));
    }
    // 输入收据终态（规格 03 §4）：succeeded → completed；abort/超时/预算/失败 → discarded
    // （未消费输入）；paused（审批拒绝等）保持 claimed，resume 继续同一输入
    if (inputReceiptState !== undefined && inputReceiptState !== "completed") {
      if (outcome.status === "succeeded") {
        inputReceiptState = "completed";
        emitInputEvent(completeInput({ inputId: inputId! }));
      } else if (outcome.status !== "paused") {
        inputReceiptState = "discarded";
        emitInputEvent(discardInput({ inputId: inputId! }));
      }
    }
    let evaluation = createEvaluationReport(this.config.quality, metrics);
    const minScenarioPassRate = this.config.quality?.minScenarioPassRate;
    let releaseReadiness = assessConfiguredReleaseReadiness(
      outcome,
      evaluation,
      minScenarioPassRate,
    );
    const irreversibleTools = [
      ...new Set(
        checkpointManager.records
          .filter((checkpoint) => !checkpoint.reversible)
          .map((checkpoint) => checkpoint.tool),
      ),
    ];
    if (irreversibleTools.length > 0) {
      releaseReadiness.warnings.push(
        `存在不可自动回退的工具执行：${irreversibleTools.join("、")}；请结合 Trace 和外部系统记录复核`,
      );
    }
    if (outcome.status === "paused") {
      persistOperation({
        eventId: randomUUID(),
        type: "PAUSE",
        reason: outcome.finishReason,
      });
    } else {
      if (outcome.status === "aborted") {
        persistOperation({
          eventId: randomUUID(),
          type: "REQUEST_ABORT",
          reason: outcome.finishReason,
        });
        persistOperation({
          eventId: randomUUID(),
          type: "FAIL",
          reason: outcome.finishReason,
        });
      } else if (outcome.status === "succeeded") {
        persistOperation({ eventId: randomUUID(), type: "COMPLETE" });
      } else {
        persistOperation({
          eventId: randomUUID(),
          type: "FAIL",
          reason: outcome.finishReason,
        });
      }
    }
    await dispatchLifecycle("run-finished", {
      runId,
      operation: operation.snapshot(),
      outcome,
      metrics,
      evaluation,
      releaseReadiness,
      checkpointCount: checkpointManager.records.length,
      artifactCount: context.artifactRecords().length,
    });
    // operation/input/lifecycle 收尾事实必须先形成稳定前缀，终态 Fact 才能成为最后一条。
    try {
      await journal.flush();
    } catch (error) {
      terminalError = durabilityFailure(error);
      outcome = new RunTerminalizer().terminalize(
        collected.slice(terminalEventCursor),
        terminalError,
      );
      evaluation = createEvaluationReport(this.config.quality, metrics);
      releaseReadiness = assessConfiguredReleaseReadiness(outcome, evaluation, minScenarioPassRate);
    }
    const terminalKind = outcome.status === "paused" ? "pause" : "finish";
    const pausedDiscoveryOwners = [
      ...discoveryContinuations.filter(
        (owner) => !consumedDiscoveryContinuations.has(owner.executionId),
      ),
      ...[...liveDiscoveryExecutions.values()]
        .filter((execution) => execution.current)
        .map((execution) => execution.catalog.owner),
    ];
    const terminalPayload = {
      operation: operation.snapshot(),
      outcome,
      metrics,
      evaluation,
      releaseReadiness,
      artifacts: context.artifactRecords(),
      extensions: context.extensions(),
      ...(outcome.status === "paused" && loopSnapshot ? { loopSnapshot } : {}),
      ...(outcome.status === "paused" && pausedDiscoveryOwners.length > 0
        ? {
            toolDiscoveryContinuations: {
              version: 1,
              owners: pausedDiscoveryOwners,
            },
          }
        : {}),
      ...(outcome.status === "paused" && deferredTerminalError
        ? { deferredTerminalError: serializeDeferredTerminalError(deferredTerminalError) }
        : {}),
    };
    const terminalDurabilityFailure =
      journal.factStatus().state === "poisoned" ||
      (terminalError instanceof CoreMindError &&
        (terminalError.code === "durability_unsupported" ||
          terminalError.code === "durability_barrier_failed" ||
          terminalError.code === "fact_ledger_poisoned"));
    let terminalPersisted = false;
    if (!terminalDurabilityFailure) {
      try {
        await journal.appendFact(terminalKind, terminalPayload, { durability: "critical" });
        terminalPersisted = true;
      } catch (error) {
        const finalDurabilityFailure = durabilityFailure(error);
        terminalError = finalDurabilityFailure;
        userEvents({
          type: "error",
          message: redactSensitiveText(finalDurabilityFailure.message),
          fatal: true,
        });
        outcome = new RunTerminalizer().terminalize(
          collected.slice(terminalEventCursor),
          terminalError,
        );
        evaluation = createEvaluationReport(this.config.quality, metrics);
        releaseReadiness = assessConfiguredReleaseReadiness(
          outcome,
          evaluation,
          minScenarioPassRate,
        );
      }
    }
    const persistedRecords = terminalPersisted ? await runStore.read(runId) : undefined;
    const persistedProjection = persistedRecords
      ? ProjectionEngine.project(persistedRecords)
      : undefined;
    const snapshot = terminalPersisted
      ? persistedProjection?.snapshot
      : createRunSnapshot({
          runId: trace.runId,
          operation: operation.snapshot(),
          outcome,
          metrics,
          evaluation,
          releaseReadiness,
          trace: trace.entries,
          checkpoints: checkpointManager.records,
          artifacts: context.artifactRecords(),
          extensions: context.extensions(),
        });
    if (!snapshot) {
      throw new CoreMindError("run_state_corrupt", "终态 Fact 已持久化，但无法重建 RunSnapshot");
    }
    let observability =
      persistedProjection?.observability ??
      fallbackObservability({
        outcome,
        operation: operation.snapshot(),
        telemetry: telemetryConfiguration,
      });
    if (persistedRecords) {
      const { consents: _consents, ...egressOptions } = this.options.telemetry ?? {};
      const delivery = await new TelemetryEgressController({
        policy: telemetryPolicy,
        ...egressOptions,
      }).export(persistedRecords);
      observability = {
        ...observability,
        telemetry: {
          ...observability.telemetry,
          ...delivery,
          source: observability.telemetry.source,
        },
      };
    }
    const childRuns = persistedRecords
      ? (await ProjectionEngine.projectTree(runStore, runId)).childRuns
      : undefined;
    return {
      runId: trace.runId,
      operation: snapshot.operation,
      outcome: snapshot.outcome,
      metrics: snapshot.metrics,
      evaluation: snapshot.evaluation,
      releaseReadiness: snapshot.releaseReadiness,
      trace: snapshot.trace,
      runStateFile: runStore.pathFor?.(runId),
      checkpoints: snapshot.checkpoints,
      outputs,
      messages: this.collectMessages() as unknown as Map<string, CoreMindMessage[]>,
      transcript,
      sessionFile,
      artifacts: snapshot.artifacts,
      extensions: snapshot.extensions,
      snapshot,
      observability,
      ...(childRuns ? { childRuns } : {}),
    };
  }

  private async runWithGuard<T>(
    timeoutMs: number,
    journal: RunStateJournal,
    knownTurnIds: () => ReadonlySet<string>,
    operation: () => Promise<T>,
    onGuardError?: (error: CoreMindError) => Promise<void> | undefined,
  ): Promise<T> {
    const signal = this.options.signal;
    if (signal?.aborted) throw new CoreMindError("aborted", "执行已中止");
    let timer: NodeJS.Timeout | undefined;
    let rejectAbort: ((reason: CoreMindError) => void) | undefined;
    let guardTriggered = false;
    const aborted = new Promise<never>((_resolve, reject) => {
      rejectAbort = reject;
    });
    const triggerGuard = (error: CoreMindError, reject: (reason: CoreMindError) => void): void => {
      if (guardTriggered) return;
      guardTriggered = true;
      // Abort 生效点（规格 03 §1）：设置事件准入分界点，此后迟到终态事实不再写入；
      // 分界前已启动的活动集合用于 R3 判定（分界前启动的工具 receipt 放行）。
      // interrupt 先触发（loop 内部取消），随后同步 abortAll 尽早终止在飞活动，
      // 让静止判定尽快满足（Cancel → Quiescent）
      journal.markAborted(knownTurnIds());
      void Promise.resolve(onGuardError?.(error)).catch(() => undefined);
      this.abortAll();
      void Promise.resolve().then(() => reject(error));
    };
    const onAbort = () => {
      if (rejectAbort) triggerGuard(new CoreMindError("aborted", "执行已中止"), rejectAbort);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const timedOut =
      timeoutMs > 0
        ? new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              triggerGuard(
                new CoreMindError("run_timeout", `运行超时（${timeoutMs}ms），已中止`),
                reject,
              );
            }, timeoutMs);
          })
        : new Promise<never>(() => {});
    try {
      return await Promise.race([operation(), aborted, timedOut]);
    } finally {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  private async executeLoopStep(
    request: LoopStepRequest,
    emit: (event: CoreMindEvent) => void,
    timeoutMs: number,
    collected: CoreMindEvent[],
  ): Promise<string> {
    const eventCursor = collected.length;
    const controller = new AbortController();
    const signal = this.options.signal
      ? AbortSignal.any([this.options.signal, controller.signal])
      : controller.signal;
    let agent: AgentDriver | undefined;
    let messageCursor = 0;
    let timer: NodeJS.Timeout | undefined;
    const operation = (async () => {
      agent = await this.createAgent(
        request.agent,
        (event) => emit({ ...event, stepId: request.stepId } as CoreMindEvent),
        request.stepId,
        signal,
      );
      signal.throwIfAborted();
      if (!agent) {
        throw new CoreMindError(
          "unknown_agent",
          `Loop 引用了未定义的 agent：${request.agent}（${request.stepId}）`,
        );
      }
      messageCursor = agent.messages().length;
      await agent.prompt(request.input);
      await agent.waitForIdle();
    })();
    try {
      if (timeoutMs > 0) {
        await Promise.race([
          operation,
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(() => {
              const failure = new CoreMindError(
                "step_timeout",
                `步骤 ${request.stepId} 执行超时（${timeoutMs}ms），已中止`,
              );
              controller.abort(failure);
              agent?.abort();
              reject(failure);
            }, timeoutMs);
          }),
        ]);
      } else {
        await operation;
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
    const stepEvents = collected.slice(eventCursor);
    const budgetExceeded = stepEvents.find((event) => event.type === "budget_exceeded");
    if (budgetExceeded?.type === "budget_exceeded") {
      throw new CoreMindError("budget_exceeded", budgetExceeded.message);
    }
    if (stepEvents.some((event) => event.type === "policy_denied")) {
      throw new CoreMindError("loop_paused", `步骤 ${request.stepId} 的工具请求未获批准`);
    }
    const messages = agent!.messages();
    const lastAssistant = [...messages].reverse().find((message) => message.role === "assistant");
    if (lastAssistant?.stopReason === "aborted") {
      throw new CoreMindError("aborted", `步骤 ${request.stepId} 已中止`);
    }
    if (lastAssistant?.stopReason === "error") {
      const agentError = lastAssistant.errorMessage ?? "模型执行失败，但未提供错误详情";
      throw normalizeExecutionError({ ...lastAssistant, errorMessage: agentError });
    }
    return extractText(messages.slice(messageCursor));
  }

  private abortAll(): void {
    const context = runContextFor(this);
    context.abortAgents();
    void context.cancelChildRuns("Runtime cancel").catch(() => undefined);
    void context.terminateEnvironment("Runtime cancel").catch(() => undefined);
  }

  private async applyRunControl(
    command: InternalRunControlCommand,
    context: RunContext<RuntimeHarness>,
    deferredTerminalError?: CoreMindError,
  ): Promise<ControlApplyResult> {
    if (command.type === "delegation_disposition") {
      const childRuns = context.currentChildRuns();
      if (!childRuns) {
        return { status: "rejected", reason: "当前 Run 没有可处置的 Child Run" };
      }
      if (deferredTerminalError && command.action === "redelegate") {
        return {
          status: "rejected",
          reason: "父级已有待恢复终态，不能重新委派 Child Run",
        };
      }
      try {
        await childRuns.recordDisposition({
          dispositionId: command.controlId,
          delegationId: command.delegationId,
          action: command.action,
          decidedBy: "human",
          reason: command.reason,
        });
        return "applied";
      } catch (error) {
        const normalized = normalizeExecutionError(error);
        return { status: "rejected", reason: normalized.message };
      }
    }
    if (command.type === "steering" || command.type === "follow_up") {
      const candidates = context
        .agentsNamed(this.mainAgentName)
        .filter((driver) => driver.canAcceptControl());
      if (candidates.length !== 1) return "accepted";
      const agent = candidates[0]!;
      return {
        status: "applied",
        afterDurable: () =>
          agent.queueControl({
            inputId: controlInputId(command.runId, command.controlId),
            type: command.type,
            message: command.message,
          }),
      };
    }
    return (
      this.options.applyControl?.(command) ?? {
        status: "rejected",
        reason: `当前入口不能应用 ${command.type} 控制`,
      }
    );
  }

  private collectMessages(): Map<string, CoreMindMessage[]> {
    return runContextFor(this).collectMessages();
  }

  /**
   * 等待静止（规格 03 §5）：所有 agent 已 idle ∧ 无 pending 工具结果 ∧
   * journal 无 pending flush（append 队列空且已落盘）。
   * 超时上限与 runTimeout 解耦（独立 quiescenceTimeout，默认 5s）：
   * 超时记录 quiescence_timeout 事件但不改变终态。返回是否达到静止。
   */
  async waitForQuiescence(timeoutMs: number = DEFAULT_QUIESCENCE_TIMEOUT_MS): Promise<boolean> {
    const context = runContextFor(this);
    const deadline = performance.now() + timeoutMs;
    for (;;) {
      if (context.isExecutionQuiescent()) return true;
      if (performance.now() >= deadline) {
        this.options.events?.({ type: "quiescence_timeout", timeoutMs });
        return false;
      }
      await new Promise((resolve) => setTimeout(resolve, QUIESCENCE_POLL_INTERVAL_MS));
    }
  }

  /** 会话配置开启时，把主 agent 本轮新增消息追加落盘（返回会话文件路径） */
  async persistSession(): Promise<string | undefined> {
    const sessionId = this.options.sessionId;
    const session = this.config.session;
    if (!sessionId || !session?.enabled) return undefined;
    const context = runContextFor(this);
    const mains = context.agentsNamed(this.mainAgentName);
    if (mains.length === 0) return undefined;
    const cm = context.sessionHandle();
    if (!cm) throw new CoreMindError("session_write_lease_invalid", "当前 Run 没有可写会话身份");
    // 只追加本轮新增：恢复历史已落盘；请求级压缩的摘要与保留区已由压缩条目代表
    let messages = mains.flatMap((main) =>
      main
        .messages()
        .slice(
          context.compactedPrefixEnd() ??
            context.initialSessionLength() ??
            this.resumedContextLength,
        ),
    );
    if (context.currentJournal()?.isAborted()) {
      // D-4 方案 A：abort 后只写已确认部分——去掉尾部未正常终止的 assistant 消息（竞态赢家文本）
      messages = trimUnconfirmedTail(messages);
    } else if (context.shouldTrimRejectedTrail()) {
      // 审批拒绝等 paused：只落已发送部分——去掉尾部未发送的工具调用产物（toolResult + toolUse）
      messages = trimRejectedTrail(messages);
    }
    await cm.appendMessages(messages);
    return cm.filePath;
  }
}

// 类内旧执行字段仅为冻结声明布局保留；真实执行态由每个 Runtime 的 Kernel/Context 隔离持有。
interface RuntimeExecutionSlot {
  sessionOptions?: CoreMindSessionOptions;
  sessionAgent?: string;
  navigatingSession?: boolean;
  taskProgram?: {
    id: string;
    execute: (call: TaskProgramCall) => Promise<void>;
  };
  sessionPreviewHistory?: CoreMindMessage[];
  explicitSessionHistory?: CoreMindMessage[];
  expectedSessionSnapshot?: string;
  running?: boolean;
  kernel?: RunKernel<RuntimeHarness, RunResult>;
  context?: RunContext<RuntimeHarness>;
  protocolToolResultFacts?: Map<string, PendingProtocolToolResultFact>;
  skills?: SkillSnapshot;
  skillExecutions?: Map<string, SkillExecution>;
}

/** 仅供 ChatSession 使用；导航与 Run 使用相同的写身份和历史水位。 */
async function navigateRuntimeSession(
  runtime: CoreMindRuntime,
  agentName: string,
  history: CoreMindMessage[],
  navigation: SessionNavigation,
): Promise<{ tree: ChatSessionTree; history?: CoreMindMessage[] }> {
  const slot = executionSlotFor(runtime);
  if (!slot.sessionOptions || slot.sessionAgent !== agentName)
    throw new CoreMindError(
      "session_navigation_invalid",
      "导航需要启用持久会话并使用会话所属主 Agent",
    );
  if (slot.running || slot.navigatingSession || boundDelegationExecutor(runtime))
    throw new CoreMindError("concurrent_run", "活动 Run 或导航期间不能操作会话树");
  slot.navigatingSession = true;
  try {
    const opts = slot.sessionOptions;
    return await withSessionWriteLease(opts.dir, opts.sessionId, async (lease) => {
      const session = await openWritableSession(opts, lease);
      if (
        navigation.type !== "inspect" &&
        historySessionSnapshot(history) !== sessionSnapshot(session)
      )
        throw new CoreMindError("session_snapshot_stale", "会话已变化，请重新打开后再导航");
      if (navigation.type === "fork") return { tree: await session.fork(navigation.at) };
      if (navigation.type === "create")
        await session.createBranch(navigation.branchId, navigation.at);
      if (navigation.type === "select") await session.selectBranch(navigation.branchId);
      const tree = await session.inspectTree();
      if (navigation.type === "inspect") return { tree };
      const restored = rememberSessionHistory(
        session,
        projectBranchMessages(await session.branchEntries()).map(
          (item) => item.message as CoreMindMessage,
        ),
      );
      slot.sessionPreviewHistory = copySessionHistory(restored);
      return { tree, history: restored };
    });
  } finally {
    slot.navigatingSession = false;
  }
}

type TaskProgramCall = (
  stepId: string,
  tool: string,
  args: unknown,
) => Promise<AgentDriverToolResult>;

/** 只供 TaskSession 使用：精确工具与子任务共享同一个 Run 的全部治理。 */
export async function runTaskProgram(
  runtime: CoreMindRuntime,
  id: string,
  execute: (call: TaskProgramCall) => Promise<void>,
): Promise<RunResult> {
  const slot = executionSlotFor(runtime);
  if (slot.running || slot.taskProgram)
    throw new CoreMindError("concurrent_run", "任务 Run 已在执行");
  slot.taskProgram = { id, execute };
  try {
    return await runtime.run();
  } finally {
    slot.taskProgram = undefined;
  }
}

interface SessionRunOwnership {
  lease: SessionWriteLease;
  released: boolean;
  retained: boolean;
}

async function executeWithSessionLease(
  runtime: CoreMindRuntime,
  options: CoreMindRuntimeOptions,
  config: CoreMindConfig,
  context: RunContext<RuntimeHarness>,
  execute: (ownership?: SessionRunOwnership) => Promise<RunResult>,
): Promise<RunResult> {
  if (!options.sessionId || !config.session?.enabled) return execute();
  const ownership: SessionRunOwnership = {
    lease: await acquireSessionWriteLease(sessionDir(config, options.configDir), options.sessionId),
    released: false,
    retained: false,
  };
  try {
    const result = await execute(ownership);
    const session = context.sessionHandle();
    if (session) {
      for (const messages of result.messages.values()) rememberSessionHistory(session, messages);
      executionSlotFor(runtime).sessionPreviewHistory = rememberSessionHistory(
        session,
        projectBranchMessages(await session.branchEntries()).map(
          (item) => item.message as CoreMindMessage,
        ),
      );
    }
    return result;
  } catch (error) {
    try {
      await releaseRunSession(ownership, context);
    } catch (cleanupError) {
      throw Object.assign(
        new CoreMindError("session_lock_recovery_required", "运行失败且会话所有权未能安全释放"),
        { cause: new AggregateError([error, cleanupError]) },
      );
    }
    throw error;
  }
}

async function releaseRunSession(
  ownership: SessionRunOwnership,
  context: RunContext<RuntimeHarness>,
): Promise<void> {
  if (ownership.released || ownership.retained) return;
  if (!context.isExecutionQuiescent()) {
    ownership.retained = true;
    throw new CoreMindError(
      "session_not_quiescent",
      "会话写入或运行尚未静止，保留写租约并等待恢复审计",
    );
  }
  ownership.released = true;
  try {
    await ownership.lease.release();
  } catch (error) {
    throw Object.assign(
      new CoreMindError("session_lock_recovery_required", "会话写租约释放失败，需核验所有权"),
      { cause: error },
    );
  }
}

const runtimeExecutionSlots = new WeakMap<CoreMindRuntime, RuntimeExecutionSlot>();

function executionSlotFor(runtime: CoreMindRuntime): RuntimeExecutionSlot {
  const existing = runtimeExecutionSlots.get(runtime);
  if (existing) return existing;
  const created: RuntimeExecutionSlot = {};
  runtimeExecutionSlots.set(runtime, created);
  return created;
}

/** 仅供同仓库 ProtocolHost：结果已写入 Runtime 的同一 journal 后才确认 accepted。 */
export function prepareProtocolToolResultFact(
  runtime: CoreMindRuntime,
  fact: ProtocolToolResultFact,
): Promise<void> {
  const slot = executionSlotFor(runtime);
  const runId = slot.kernel?.currentContext()?.currentRunId();
  if (!runId || runId !== fact.runId) {
    throw new CoreMindError("run_state_failed", "Protocol v2 工具结果没有匹配的活动 Run");
  }
  const validated = validateProtocolToolResultFact(fact, fact.runId, fact.callId);
  const key = protocolToolResultKey(fact.runId, fact.callId);
  slot.protocolToolResultFacts ??= new Map();
  const facts = slot.protocolToolResultFacts;
  const fingerprint = fingerprintEffectReceiptValue(validated);
  const existing = facts.get(key);
  if (existing) {
    if (existing.fingerprint !== fingerprint) {
      throw new CoreMindError("run_state_conflict", "Protocol v2 工具结果身份冲突");
    }
    return existing.promise;
  }
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  void promise.catch(() => undefined);
  facts.set(key, {
    fact: validated,
    fingerprint,
    promise,
    resolve,
    reject,
    appendStarted: false,
  });
  return promise;
}

async function settleProtocolToolResultFacts(runtime: CoreMindRuntime): Promise<void> {
  const facts = executionSlotFor(runtime).protocolToolResultFacts;
  if (!facts || facts.size === 0) return;
  const unfinished = [...facts.values()];
  for (const pending of unfinished) {
    if (!pending.appendStarted) {
      pending.reject(
        new CoreMindError("run_state_failed", "Run 结束前未持久化 Protocol v2 工具结果 Fact"),
      );
    }
  }
  await Promise.allSettled(
    unfinished.filter((pending) => pending.appendStarted).map((p) => p.promise),
  );
  facts.clear();
}

function protocolToolResultKey(runId: string, callId: string): string {
  return `${runId}\u0000${callId}`;
}

function runContextFor(runtime: CoreMindRuntime): RunContext<RuntimeHarness> {
  const slot = executionSlotFor(runtime);
  const kernelContext = slot.kernel?.currentContext();
  if (kernelContext) return kernelContext;
  slot.context ??= new RunContext<RuntimeHarness>();
  return slot.context;
}

/** 便捷入口：加载配置 → 构建运行时 */
export async function buildAgentFromConfig(
  options: CoreMindRuntimeOptions,
): Promise<CoreMindRuntime> {
  return CoreMindRuntime.create(options);
}

/** 静止等待默认超时（规格 03 §5：默认 5s，与 runTimeout 解耦） */
const DEFAULT_QUIESCENCE_TIMEOUT_MS = 5_000;

/** 静止轮询间隔：兼顾及时性（Cancel → Quiescent p95 < 250ms）与避免忙等 */
const QUIESCENCE_POLL_INTERVAL_MS = 1;

const DELEGATED_SAFE_BUILTIN_TOOLS = new Set(["web-fetch", "write"]);

/** Child 只保留显式网络读取与受 Checkpoint/Lease 保护的写入，不加载脚本、进程或扫描工具。 */
function isDelegatedBuiltinToolConfig(tool: ToolConfig): boolean {
  return "id" in tool && DELEGATED_SAFE_BUILTIN_TOOLS.has(tool.id);
}

function isDelegatedSafeToolName(tool: string): boolean {
  return DELEGATED_SAFE_BUILTIN_TOOLS.has(tool);
}

function needsFrozenSkillAuthority(
  agents: Record<string, AgentConfig>,
  snapshot: SkillSnapshot | undefined,
  name: string,
  seen = new Set<string>(),
): boolean {
  if (!snapshot || seen.has(name) || !Object.hasOwn(agents, name)) return false;
  seen.add(name);
  return (
    (snapshot.agents[name]?.standard.length ?? 0) > 0 ||
    Object.keys(agents[name]!.delegation?.targets ?? {}).some((target) =>
      needsFrozenSkillAuthority(agents, snapshot, target, seen),
    )
  );
}

const DELEGATED_TOOL_ENV_ALLOWLIST = new Set([
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "WINDIR",
  "COMSPEC",
  "TEMP",
  "TMP",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERM",
  "COLORTERM",
  "NO_COLOR",
  "FORCE_COLOR",
]);

/** Provider 仍使用完整认证环境；Child 工具只取得平台运行必需变量。 */
export function delegatedToolEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => DELEGATED_TOOL_ENV_ALLOWLIST.has(name.toUpperCase())),
  );
}

/** 只把本次任务与显式引用标识符交给 Child；父 Session、文件和工具输出不参与构造。 */
function propagatedChildRunError(result: ChildRunResult): CoreMindError {
  return normalizeExecutionError(
    result.outcome.error ?? {
      code: result.outcome.finishReason,
      message: `Child Run 终态已由 Delegation Disposition 传播：${result.outcome.finishReason}`,
    },
  );
}

/** 父级形成任何真实终态前，撤销所有尚未建立 successor 的重新委派意图。 */
export async function cancelPendingRedelegationsBeforeTerminal(
  childRuns:
    | Pick<ChildRunCoordinator, "cancelPendingRedelegations" | "continuationGate">
    | undefined,
  terminalError: unknown,
): Promise<ChildRunContinuationGate | undefined> {
  if (!childRuns) return undefined;
  const normalized = normalizeExecutionError(terminalError);
  const gateBeforeTerminal = childRuns.continuationGate();
  if (
    normalized.code !== "delegation_disposition_required" ||
    gateBeforeTerminal.status === "propagate_terminal"
  ) {
    await childRuns.cancelPendingRedelegations(
      normalized.code,
      `父 Run 以 ${normalized.code} 形成终态，撤销尚未执行的重新委派`,
    );
  }
  return childRuns.continuationGate();
}

interface DeferredTerminalErrorPayload {
  schemaVersion: 1;
  code: string;
  message: string;
  audit?: { originalCode: string };
}

function delegationDispositionRequiredError(delegationId: string): CoreMindError {
  return new CoreMindError(
    "delegation_disposition_required",
    `DelegationId ${delegationId} 尚未完成持久处置，父 Run 不能继续或形成终态`,
  );
}

function serializeDeferredTerminalError(error: unknown): DeferredTerminalErrorPayload {
  const normalized = normalizeExecutionError(error);
  return {
    schemaVersion: 1,
    code: normalized.code,
    message: normalized.message,
    ...(normalized.audit ? { audit: structuredClone(normalized.audit) } : {}),
  };
}

function restoreDeferredTerminalError(
  records: readonly RunStateRecord[] | undefined,
): CoreMindError | undefined {
  const pause = records
    ? [...records].reverse().find((record) => record.kind === "pause")
    : undefined;
  if (!pause || pause.payload === null || typeof pause.payload !== "object") return undefined;
  const candidate = (pause.payload as { deferredTerminalError?: unknown }).deferredTerminalError;
  if (candidate === undefined) return undefined;
  if (candidate === null || typeof candidate !== "object") {
    throw new CoreMindError("run_state_corrupt", "暂停记录的父级延迟终态不是对象");
  }
  const payload = candidate as Partial<DeferredTerminalErrorPayload>;
  const audit = payload.audit;
  if (
    payload.schemaVersion !== 1 ||
    typeof payload.code !== "string" ||
    !isErrorCode(payload.code) ||
    typeof payload.message !== "string" ||
    payload.message.length === 0 ||
    (audit !== undefined &&
      (audit === null ||
        typeof audit !== "object" ||
        typeof audit.originalCode !== "string" ||
        audit.originalCode.length === 0))
  ) {
    throw new CoreMindError("run_state_corrupt", "暂停记录的父级延迟终态合同非法");
  }
  return new CoreMindError(
    payload.code,
    payload.message,
    audit ? { originalCode: audit.originalCode } : undefined,
  );
}

function delegatedInitialPrompt(request: ChildRunDelegationRequest): string {
  const resolvedReferences = request.context.resolvedReferences ?? [];
  const references = [...new Set(request.context.references)];
  if (
    resolvedReferences.length !== references.length ||
    resolvedReferences.some((resolved, index) => resolved.reference !== references[index])
  ) {
    throw new CoreMindError(
      "child_run_policy_escalation",
      "Child Runtime 拒绝未解析或不完整的 Delegated Context 引用",
    );
  }
  return buildDelegatedInitialPrompt(request.task, resolvedReferences);
}

function tightenDelegationBudget(
  configured: ChildRunBudgetAllocation,
  inherited: ChildRunBudgetAllocation,
): ChildRunBudgetAllocation {
  return Object.fromEntries(
    (Object.keys(configured) as (keyof ChildRunBudgetAllocation)[]).map((key) => [
      key,
      Math.min(configured[key], inherited[key]),
    ]),
  ) as unknown as ChildRunBudgetAllocation;
}

async function assertRuntimeChildPolicyAuthority(input: {
  policy: ChildRunPolicySnapshot;
  config: CoreMindConfig;
  model: ChildRunModelSnapshot;
  executionEnvironment: ExecutionEnvironment;
  workspaceRoot: string;
  tools: ReadonlySet<string>;
  limits: ResolvedRuntimeLimits;
  enforceRuntimeBudget: boolean;
  enforceDelegatedToolBoundary: boolean;
  trustedSkillLoader?: boolean;
}): Promise<void> {
  const {
    policy,
    config,
    model,
    executionEnvironment,
    workspaceRoot,
    tools,
    limits,
    enforceRuntimeBudget,
    enforceDelegatedToolBoundary,
    trustedSkillLoader,
  } = input;
  const unsafeTool = enforceDelegatedToolBoundary
    ? [...tools].find(
        (tool) =>
          !isDelegatedSafeToolName(tool) && !(trustedSkillLoader && tool === SKILL_TOOL_NAME),
      )
    : undefined;
  if (unsafeTool) {
    throw new CoreMindError(
      "child_run_policy_escalation",
      `Child Runtime 工具 ${unsafeTool} 不能证明不会扩展 Delegated Context`,
    );
  }
  const canonicalRoot = await canonicalizeWorkspace(workspaceRoot);
  if (!matchesRuntimeChildModel(policy.model, model)) {
    throw new CoreMindError(
      "child_run_policy_escalation",
      "Child Run 父策略模型与当前 Runtime 的实际 Provider/model 不一致",
    );
  }
  if (
    policy.workspace.canonicalRoot !== canonicalRoot ||
    policy.workspace.lease !== "shared_canonical"
  ) {
    throw new CoreMindError(
      "child_run_policy_escalation",
      "Child Run 父策略 Workspace 必须绑定当前 Runtime 的 canonical root 与共享租约",
    );
  }
  const permissions = {
    mode: config.permissions?.mode ?? "ask",
    workspaceOnly: config.permissions?.workspaceOnly ?? true,
    network: config.permissions?.network ?? "ask",
  };
  if (
    policy.permissions.mode !== permissions.mode ||
    policy.permissions.workspaceOnly !== permissions.workspaceOnly ||
    policy.permissions.network !== permissions.network ||
    [...tools].some((tool) => !policy.permissions.tools.includes(tool)) ||
    policy.permissions.paths.some(
      (allowedPath) => path.isAbsolute(allowedPath) || allowedPath.split(/[\\/]/u).includes(".."),
    ) ||
    policy.permissions.credentials.length > 0
  ) {
    throw new CoreMindError(
      "child_run_policy_escalation",
      "Child Run 父策略权限、工具、路径或凭据范围不是当前 Runtime 的真实子集",
    );
  }
  if (limits.maxTokens === undefined || limits.maxCostUsd === undefined) {
    throw new CoreMindError(
      "child_run_policy_escalation",
      "启用 Child Run 前必须为父 Runtime 显式配置 maxTokens 与 maxCostUsd",
    );
  }
  if (enforceRuntimeBudget) {
    const budgetBounds = {
      tokens: limits.maxTokens,
      toolCalls: limits.maxToolCalls,
      costUsd: limits.maxCostUsd,
      wallTimeMs: limits.runTimeoutMs,
      steps: limits.maxSteps,
    };
    for (const key of Object.keys(budgetBounds) as (keyof typeof budgetBounds)[]) {
      if (budgetBounds[key] > policy.budget[key]) {
        throw new CoreMindError(
          "child_run_policy_escalation",
          `Child Runtime 的 ${key} 实际上限超过父级划拨预算`,
        );
      }
    }
  }
  try {
    await resolveExecutionEnvironment(executionEnvironment, policy.environment);
    if (executionEnvironment.hostNetwork && (tools.has("web-fetch") || tools.has("web-search"))) {
      await resolveExecutionEnvironment(executionEnvironment.hostNetwork, policy.environment);
    }
  } catch (error) {
    throw new CoreMindError(
      "child_run_policy_escalation",
      error instanceof Error ? error.message : String(error),
    );
  }
}

function matchesRuntimeChildModel(
  expected: ChildRunModelSnapshot,
  actual: ChildRunModelSnapshot,
): boolean {
  return (
    expected.providerId === actual.providerId &&
    expected.model === actual.model &&
    fingerprintEffectReceiptValue(expected.options ?? null) ===
      fingerprintEffectReceiptValue(actual.options ?? null) &&
    expected.providerConfigFingerprint === actual.providerConfigFingerprint &&
    expected.agentPromptFingerprint === actual.agentPromptFingerprint &&
    expected.agentDelegationFingerprint === actual.agentDelegationFingerprint
  );
}

/**
 * 静止判定（规格 03 §5）：quiescent ⇔ 所有 agent 已 idle ∧ 无 pending 工具结果 ∧
 * journal 无 pending flush。模块级函数而非 private 方法：避免进入 untrimmed d.ts
 * （#39 教训：类私有成员也会进 d.ts，冻结基线逐字哈希会失败）。
 */
function durabilityFailure(error: unknown): CoreMindError {
  return error instanceof CoreMindError
    ? error
    : new CoreMindError(
        "durability_barrier_failed",
        error instanceof Error ? error.message : String(error),
      );
}

/**
 * 从既有事件序列提取已登记的输入 ID（resume 时沿用原 run 的收据，
 * 使收据链跨 run 连续——规格 03 §4：输入收据参与恢复合法性判定）。
 */
function resumedInputId(events: readonly CoreMindEvent[]): InputId | undefined {
  for (const event of events) {
    if (event.type === "input_receipt" && !isControlInputId(event.inputId))
      return event.inputId as InputId;
  }
  return undefined;
}

function toolCallIdentity(
  agent: string,
  stepId: string | undefined,
  callId: string,
): ToolCallIdentity {
  return { agent, callId, ...(stepId ? { stepId } : {}) };
}

function validateProtocolToolResultFact(
  fact: ProtocolToolResultFact,
  runId: string,
  callId: string,
): ProtocolToolResultFact {
  if (
    fact.schemaVersion !== 1 ||
    fact.runId !== runId ||
    fact.callId !== callId ||
    fact.resultId.trim().length === 0 ||
    fact.registrationId.trim().length === 0 ||
    !/^[0-9a-f]{64}$/u.test(fact.requestFingerprint)
  ) {
    throw new CoreMindError("run_state_failed", "Protocol v2 工具结果 Fact 身份非法");
  }
  return structuredClone(fact);
}

/** 分界前已启动的活动集合（R3 判定用）：从已收集事件的 turnId 提取 */
function knownTurnIdsFrom(collected: readonly CoreMindEvent[]): Set<string> {
  return new Set(
    collected.flatMap((event) => {
      const turnId = (event as { turnId?: string }).turnId;
      return turnId ? [turnId] : [];
    }),
  );
}

function traceFactDurability(
  event: CoreMindEvent,
  capabilities: ReadonlyMap<string, { tool: string; capability: ResolvedToolCapability }>,
): RunStoreDurability {
  switch (event.type) {
    case "capability_resolved":
      return "ordinary";
    case "workspace_lease":
      return "critical";
    case "tool_result": {
      const callId = event.callId;
      if (!callId) return "critical";
      return (
        capabilities.get(toolCapabilityCallKey(event.agent, event.stepId, callId))?.capability
          .durability ?? "critical"
      );
    }
    case "tool_attempt":
      return "critical";
    case "tool_lifecycle":
      return "ordinary";
    case "effect_receipt":
      return event.status === "not_started" ? "ordinary" : "critical";
    case "approval_required":
    case "approval_resolved":
    case "policy_denied":
      return "critical";
    default:
      return "ordinary";
  }
}

/** D-4 方案 A：去掉尾部未正常终止的 assistant 消息（abort 竞态赢家文本不落会话树） */
function trimUnconfirmedTail(messages: readonly CoreMindMessage[]): CoreMindMessage[] {
  let end = messages.length;
  while (end > 0) {
    const last = messages[end - 1]!;
    if (last.role === "assistant" && last.stopReason !== "stop") end -= 1;
    else break;
  }
  return messages.slice(0, end);
}

/** 审批拒绝等 paused：去掉尾部未发送的工具调用产物（toolResult 及配对的 assistant toolUse） */
function trimRejectedTrail(messages: readonly CoreMindMessage[]): CoreMindMessage[] {
  let end = messages.length;
  while (end > 0) {
    const last = messages[end - 1];
    if (last?.role === "toolResult") {
      end -= 1;
      continue;
    }
    if (last?.role === "assistant" && last.stopReason === "toolUse") {
      end -= 1;
      continue;
    }
    break;
  }
  return messages.slice(0, end);
}

function sessionDir(config: CoreMindConfig, configDir: string): string {
  const configured = config.session?.dir;
  return configured ? path.resolve(configDir, configured) : path.join(configDir, "sessions");
}

function telemetryPolicyFromConfig(config: CoreMindConfig): TelemetryPolicy {
  return {
    mode: config.telemetry?.mode ?? "DISABLED",
    contentLevel: config.telemetry?.contentLevel ?? "metrics_only",
    allowedFields: config.telemetry?.allowedFields ?? [],
    ...(config.telemetry?.endpoint ? { endpoint: config.telemetry.endpoint } : {}),
  };
}

function fallbackObservability(input: {
  outcome: RunOutcome;
  operation: DurableOperationSnapshot;
  telemetry: ReturnType<typeof createTelemetryConfigurationFact>;
}): LocalObservabilityProjection {
  const projection = projectLocalObservability([], {
    runStatus: input.outcome.status === "paused" ? "paused" : "finished",
    resumable: input.outcome.status === "paused" && input.operation.state === "paused",
    operationState: input.operation.state,
  });
  return {
    ...projection,
    telemetry: {
      ...projection.telemetry,
      mode: input.telemetry.mode,
      contentLevel: input.telemetry.contentLevel,
      allowedFields: input.telemetry.allowedFields,
      ...(input.telemetry.endpointOrigin ? { endpointOrigin: input.telemetry.endpointOrigin } : {}),
      source: input.telemetry.mode === "DISABLED" ? "default" : "configured",
    },
  };
}

function firstKey(record: Record<string, unknown>): string | undefined {
  return Object.keys(record)[0];
}
