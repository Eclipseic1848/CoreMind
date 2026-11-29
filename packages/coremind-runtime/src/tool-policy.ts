import { lstat, realpath } from "node:fs/promises";
import path from "node:path";
import {
  type PermissionsConfig,
  TOOL_EFFECT_OPERATIONS,
  type ToolEffectDeclaration,
  type ToolEffectOperation,
  toolEffectOperationsForCapability,
} from "coremind-config";
import {
  inferLegacyToolCapability,
  isResolvedToolCapability,
  type ResolvedToolCapability,
  resolveToolCapability,
} from "coremind-tools";
import { assertSingleLinkWriteTarget, resolveFileToolTarget } from "coremind-tools/internal";
import { DELEGATION_DISPOSITION_TOOL_NAME, DELEGATION_TOOL_NAME } from "./delegation-tool.js";
import { fingerprintEffectReceiptValue } from "./effect-receipt-binding.js";
import { collectDeclaredStringFields } from "./tool-effect-selectors.js";

export type ToolRisk = "low" | "high";
export type ApprovalDecision = "allow" | "deny";

export interface ToolEffect {
  operations: ToolEffectOperation[];
  paths: string[];
  urls: string[];
  reversible: boolean;
  declared: boolean;
}

export interface ToolApprovalRequest {
  approvalId: string;
  runId: string;
  agent: string;
  tool: string;
  callId?: string;
  stepId?: string;
  args: unknown;
  /** 绑定审批时看到的完整 canonical 参数；参数变化后不得复用批准。 */
  argumentsFingerprint: string;
  /** Delegation 专用：与实际 Child Run 创建 Fact 完全相同的输入指纹。 */
  delegationInputFingerprint?: string;
  risk: ToolRisk;
  reason: string;
  effect: ToolEffect;
  capability?: ResolvedToolCapability;
}

export interface ToolPolicyDecision {
  allowed: boolean;
  reason: string;
  approvalId?: string;
  approvedBy?: "configuration" | "mode" | "user";
}

export interface ToolPolicyOptions {
  permissions?: PermissionsConfig;
  cwd: string;
  runId: string;
  approve?: (request: ToolApprovalRequest) => Promise<ApprovalDecision>;
  createApprovalId: () => string;
  allowedPaths?: readonly string[];
  /** Runtime 绑定的框架状态；命名空间用于兼容状态与业务文件混放。 */
  protectedPaths?: readonly (
    | string
    | { path: string; contains: (relativePath: string) => boolean }
  )[];
  platform?: NodeJS.Platform;
  onApprovalRequired?: (request: ToolApprovalRequest) => void;
  onApprovalResolved?: (
    request: ToolApprovalRequest,
    decision: ApprovalDecision,
    reason?: string,
  ) => void;
  delegation?: { isAssistedPreapproved: (agent: string, target: string) => boolean };
}

const PATH_KEYS = new Set(["path", "file", "filepath", "cwd", "directory"]);

/** 三档权限的唯一判定点；显式 deny 和工作区边界始终优先。 */
export class ToolPolicy {
  private readonly permissions: Required<
    Pick<PermissionsConfig, "mode" | "workspaceOnly" | "network" | "allow" | "deny">
  >;

  constructor(private readonly options: ToolPolicyOptions) {
    this.permissions = {
      mode: options.permissions?.mode ?? "ask",
      workspaceOnly: options.permissions?.workspaceOnly ?? true,
      network: options.permissions?.network ?? "ask",
      allow: options.permissions?.allow ?? [],
      deny: options.permissions?.deny ?? [],
    };
  }

  /** 目录只排除无需参数即可确定的拒绝；实际参数和审批仍由 authorize 判定。 */
  allowsDeclaration(tool: string, capability: ResolvedToolCapability): boolean {
    return this.staticDenial(tool, capability) === undefined;
  }

  private hasRestrictedChildPaths(): boolean {
    return (
      this.options.allowedPaths !== undefined &&
      !this.options.allowedPaths.some(
        (allowedPath) =>
          path.resolve(this.options.cwd, allowedPath) === path.resolve(this.options.cwd),
      )
    );
  }

  private staticDenial(tool: string, capability: ResolvedToolCapability): string | undefined {
    if (matchesAny(tool, this.permissions.deny)) return `工具 ${tool} 在 permissions.deny 中`;
    if (capability.resolution === "fallback") {
      return `自定义工具 ${tool} 未声明副作用或完整 Capability，无法安全解析：${capability.issues.join("、")}`;
    }
    if (capability.effect === "unknown" && capability.checkpoint === "unsupported") {
      return `工具 ${tool} 的 Effect 未知且无法建立必要 Checkpoint，已在执行前阻断`;
    }
    if (
      this.hasRestrictedChildPaths() &&
      ["process", "external", "unknown"].includes(capability.effect)
    ) {
      return `工具 ${tool} 未暴露可验证的 Child Run allowlist 内目标路径`;
    }
    if (
      tool === "bash" &&
      (this.options.platform ?? process.platform) === "win32" &&
      (this.permissions.mode !== "full" ||
        this.permissions.workspaceOnly ||
        this.permissions.network !== "allow")
    ) {
      return "Windows 主机 Shell 无法证明工作区或网络约束，已拒绝；请改用文件工具，或在 WSL2 中运行 CoreMind";
    }
    if (
      capability.effect === "unknown" &&
      (this.permissions.workspaceOnly || this.permissions.network !== "allow")
    ) {
      return `自定义工具 ${tool} 未声明副作用，无法证明其满足工作区或网络约束`;
    }
    if (
      capability.source !== "builtin" &&
      ["process", "external", "unknown"].includes(capability.effect) &&
      (this.permissions.workspaceOnly || this.permissions.network !== "allow")
    ) {
      return `自定义工具 ${tool} 的 process/external 副作用无法证明满足工作区或网络约束`;
    }
    if (
      ["network", "external"].includes(capability.effect) &&
      this.permissions.network === "deny"
    ) {
      return `网络策略拒绝工具 ${tool}`;
    }
    return undefined;
  }

  async authorize(
    agent: string,
    tool: string,
    args: unknown,
    capabilityOrDeclaration?: ResolvedToolCapability | ToolEffectDeclaration,
    selectors?: ToolEffectDeclaration,
    delegationInputFingerprint?: string,
    identity?: { callId?: string; stepId?: string; signal?: AbortSignal },
  ): Promise<ToolPolicyDecision> {
    const signal = identity?.signal;
    signal?.throwIfAborted();
    const capability = resolvePolicyCapability(tool, capabilityOrDeclaration);
    const staticDenial = this.staticDenial(tool, capability);
    if (staticDenial) return { allowed: false, reason: staticDenial };
    const effect = resolveToolEffect(
      args,
      capability,
      selectors ?? legacySelectors(capabilityOrDeclaration),
    );
    try {
      const target = await resolveFileToolTarget(tool, args, this.options.cwd);
      if (target !== undefined) effect.paths = [target];
    } catch (error) {
      return {
        allowed: false,
        reason: `无法确认文件目标：${error instanceof Error ? error.message : String(error)}`,
      };
    }
    // 内置读取工具省略 path 时读取整个工作区；无关字段不能缩小其真实目标。
    if (["ls", "grep", "find", "git_diff", "git_log", "git_status"].includes(tool)) {
      const target = (args as { path?: unknown } | null)?.path;
      if (tool === "git_status" || typeof target !== "string" || target.length === 0) {
        effect.paths.push(".");
      }
    }
    if (
      this.hasRestrictedChildPaths() &&
      capability.effect === "workspace" &&
      effect.paths.length === 0
    ) {
      return {
        allowed: false,
        reason: `工具 ${tool} 未暴露可验证的 Child Run allowlist 内目标路径`,
      };
    }

    const customTool = capability.source !== "builtin";
    if (
      customTool &&
      this.permissions.workspaceOnly &&
      effect.operations.includes("write") &&
      effect.paths.length === 0
    ) {
      return {
        allowed: false,
        reason: `自定义写工具 ${tool} 未暴露可检查的目标路径，无法证明其仅修改工作区`,
      };
    }
    if (this.permissions.workspaceOnly) {
      const escaped = await this.findEscapedPath(effect.paths);
      if (escaped) {
        return { allowed: false, reason: `路径超出工作区，已拒绝：${escaped}` };
      }
    }
    if (this.options.allowedPaths) {
      const outsideAllowedPath = await this.findOutsideAllowedPaths(effect.paths);
      if (outsideAllowedPath) {
        return {
          allowed: false,
          reason: `路径超出 Child Run allowlist，已拒绝：${outsideAllowedPath}`,
        };
      }
    }

    if (effect.operations.includes("write") && this.options.protectedPaths?.length) {
      if (effect.paths.length === 0) {
        return { allowed: false, reason: `工具 ${tool} 未暴露可检查的写入目标，无法保护框架状态` };
      }
      try {
        const protectedPath = await this.findProtectedPath(effect.paths);
        if (protectedPath) {
          return {
            allowed: false,
            reason: `普通业务工具不得改写框架状态或其父目录：${protectedPath}`,
          };
        }
      } catch {
        return { allowed: false, reason: "无法确认框架状态写入边界，已拒绝" };
      }
    }

    signal?.throwIfAborted();
    const networkTool =
      capability.effect === "network" || capability.effect === "external" || effect.urls.length > 0;
    if (networkTool && this.permissions.network === "deny") {
      return { allowed: false, reason: `网络策略拒绝工具 ${tool}` };
    }

    if (tool === DELEGATION_DISPOSITION_TOOL_NAME) {
      return {
        allowed: true,
        reason: "Delegation Disposition 仅记录受 Coordinator 安全门约束的持久决定",
        approvedBy: "configuration",
      };
    }
    if (tool === DELEGATION_TOOL_NAME) {
      const target = delegationTarget(args);
      if (this.permissions.mode === "full") {
        return { allowed: true, reason: "完全访问模式允许合规委派", approvedBy: "mode" };
      }
      if (
        this.permissions.mode === "assisted" &&
        target !== undefined &&
        this.options.delegation?.isAssistedPreapproved(agent, target)
      ) {
        return {
          allowed: true,
          reason: `Config 已预批准 Delegation Target ${target}`,
          approvedBy: "configuration",
        };
      }
    } else {
      if (
        matchesAny(tool, this.permissions.allow) ||
        (capability.effect === "network" && this.permissions.network === "allow")
      ) {
        return { allowed: true, reason: "配置已预先允许", approvedBy: "configuration" };
      }
      if (
        this.permissions.mode === "full" &&
        !(networkTool && this.permissions.network === "ask")
      ) {
        return { allowed: true, reason: "完全访问模式", approvedBy: "mode" };
      }
      if (this.permissions.mode === "assisted" && isLowRisk(capability) && !networkTool) {
        return { allowed: true, reason: "帮我批准模式的工作区内低风险工具", approvedBy: "mode" };
      }
    }

    const risk: ToolRisk = isLowRisk(capability) && !networkTool ? "low" : "high";
    const request: ToolApprovalRequest = {
      approvalId: this.options.createApprovalId(),
      runId: this.options.runId,
      agent,
      tool,
      ...(identity?.callId !== undefined ? { callId: identity.callId } : {}),
      ...(identity?.stepId !== undefined ? { stepId: identity.stepId } : {}),
      args,
      argumentsFingerprint: fingerprintEffectReceiptValue(args),
      ...(tool === DELEGATION_TOOL_NAME && delegationInputFingerprint
        ? { delegationInputFingerprint }
        : {}),
      risk,
      reason:
        tool === DELEGATION_TOOL_NAME
          ? "当前权限模式要求批准该固定目标、任务和预算的委派"
          : risk === "high"
            ? "敏感工具需要批准"
            : "请求批准模式要求逐项确认",
      effect,
      capability,
    };
    this.options.onApprovalRequired?.(request);
    if (!this.options.approve) {
      this.options.onApprovalResolved?.(request, "deny");
      signal?.throwIfAborted();
      return {
        allowed: false,
        reason: `工具 ${tool} 需要用户批准，但当前调用方未提供审批处理器`,
        approvalId: request.approvalId,
      };
    }
    let onAbort: (() => void) | undefined;
    let decision: ApprovalDecision;
    try {
      signal?.throwIfAborted();
      // 仅取消框架等待；宿主回调的迟到结果不能重新批准已取消的 Call。
      decision = signal
        ? await new Promise<ApprovalDecision>((resolve, reject) => {
            onAbort = () => reject(signal.reason);
            if (signal.aborted) onAbort();
            else signal.addEventListener("abort", onAbort, { once: true });
            Promise.resolve()
              .then(() => {
                signal.throwIfAborted();
                return this.options.approve!(request);
              })
              .then(resolve, reject);
          })
        : await this.options.approve(request);
      signal?.throwIfAborted();
    } catch (error) {
      this.options.onApprovalResolved?.(
        request,
        "deny",
        signal?.aborted ? undefined : "宿主审批处理器异常，工具未执行",
      );
      throw error;
    } finally {
      if (onAbort) signal?.removeEventListener("abort", onAbort);
    }
    this.options.onApprovalResolved?.(request, decision);
    return {
      allowed: decision === "allow",
      reason: decision === "allow" ? "用户已批准" : "用户已拒绝",
      approvalId: request.approvalId,
      ...(decision === "allow" ? { approvedBy: "user" as const } : {}),
    };
  }

  private async findEscapedPath(candidates: string[]): Promise<string | undefined> {
    if (candidates.length === 0) return undefined;
    const lexicalCwd = path.resolve(this.options.cwd);
    const canonicalCwd = await canonicalize(lexicalCwd);
    for (const candidate of candidates) {
      const addressed = path.resolve(lexicalCwd, candidate);
      // 已绑定的文件目标可能使用短路径或目录链接对应的真实根。
      if (isOutside(lexicalCwd, addressed) && isOutside(canonicalCwd, addressed)) return candidate;
      const canonicalTarget = await canonicalize(addressed);
      if (isOutside(canonicalCwd, canonicalTarget)) return candidate;
    }
    return undefined;
  }

  private async findOutsideAllowedPaths(candidates: string[]): Promise<string | undefined> {
    if (candidates.length === 0) return undefined;
    const lexicalCwd = path.resolve(this.options.cwd);
    const allowedRoots = await Promise.all(
      (this.options.allowedPaths ?? []).map(async (allowedPath) => {
        const lexical = path.resolve(lexicalCwd, allowedPath);
        return { lexical, canonical: await canonicalize(lexical) };
      }),
    );
    for (const candidate of candidates) {
      const lexicalTarget = path.resolve(lexicalCwd, candidate);
      const canonicalTarget = await canonicalize(lexicalTarget);
      const allowed = allowedRoots.some(
        (root) =>
          (!isOutside(root.lexical, lexicalTarget) || !isOutside(root.canonical, lexicalTarget)) &&
          !isOutside(root.canonical, canonicalTarget),
      );
      if (!allowed) return candidate;
    }
    return undefined;
  }

  private async findProtectedPath(candidates: string[]): Promise<string | undefined> {
    const protectedPaths = await Promise.all(
      (this.options.protectedPaths ?? []).map(async (entry) => ({
        path: await canonicalize(typeof entry === "string" ? entry : entry.path, true),
        contains: typeof entry === "string" ? undefined : entry.contains,
      })),
    );
    for (const candidate of candidates) {
      const target = await canonicalize(path.resolve(this.options.cwd, candidate), true);
      await assertSingleLinkWriteTarget(target);
      for (const entry of protectedPaths) {
        if (!isOutside(target, entry.path)) return candidate;
        if (
          !isOutside(entry.path, target) &&
          (!entry.contains || entry.contains(path.relative(entry.path, target)))
        ) {
          return candidate;
        }
      }
    }
    return undefined;
  }
}

function delegationTarget(args: unknown): string | undefined {
  if (typeof args !== "object" || args === null || Array.isArray(args)) return undefined;
  const target = (args as Record<string, unknown>).target;
  return typeof target === "string" ? target : undefined;
}

function isOutside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
}

function matchesAny(tool: string, patterns: string[]): boolean {
  return patterns.some((pattern) => {
    if (pattern === "*") return true;
    if (pattern.endsWith("*")) return tool.startsWith(pattern.slice(0, -1));
    return tool === pattern;
  });
}

function collectPathArguments(value: unknown): string[] {
  if (value === null || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap(collectPathArguments);
  const paths: string[] = [];
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (PATH_KEYS.has(key.toLowerCase()) && typeof item === "string" && item.length > 0) {
      paths.push(item);
    }
    paths.push(...collectPathArguments(item));
  }
  return paths;
}

function resolveToolEffect(
  args: unknown,
  capability: ResolvedToolCapability,
  selectors?: ToolEffectDeclaration,
): ToolEffect {
  const paths = [
    ...collectPathArguments(args),
    ...collectDeclaredStringFields(args, selectors?.pathFields ?? []),
  ];
  // 内置文件工具的正文与搜索词可能是链接，其实现只访问本地文件。
  const localFileTool =
    capability.source === "builtin" &&
    ["read", "write", "edit", "ls", "find", "grep"].includes(capability.tool);
  const urls = [
    ...(localFileTool ? [] : collectUrls(args)),
    ...collectDeclaredStringFields(args, selectors?.urlFields ?? []).filter(isHttpUrl),
  ];
  const operations = toolEffectOperationsForCapability(capability.effect);
  if (urls.length > 0 && !operations.includes("network")) operations.push("network");
  return {
    operations,
    paths: unique(paths),
    urls: unique(urls),
    reversible:
      selectors?.reversible ?? (capability.replay === "safe" || capability.replay === "idempotent"),
    declared: capability.resolution === "resolved",
  };
}

function collectUrls(value: unknown): string[] {
  if (typeof value === "string") return isHttpUrl(value) ? [value] : [];
  if (value === null || typeof value !== "object") return [];
  if (Array.isArray(value)) return value.flatMap(collectUrls);
  return Object.values(value as Record<string, unknown>).flatMap(collectUrls);
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function isLowRisk(capability: ResolvedToolCapability): boolean {
  return capability.effect === "none" || capability.effect === "workspace";
}

function resolvePolicyCapability(
  tool: string,
  input: ResolvedToolCapability | ToolEffectDeclaration | undefined,
): ResolvedToolCapability {
  if (isResolvedToolCapability(input, tool)) return input;
  if (isLegacyEffectDeclaration(input)) return inferLegacyToolCapability(tool, input);
  if (input) return resolveToolCapability({ tool: `${tool}:invalid_capability` });
  return resolveToolCapability({ tool });
}

function isLegacyEffectDeclaration(value: unknown): value is ToolEffectDeclaration {
  return (
    value !== null &&
    typeof value === "object" &&
    "operations" in value &&
    Array.isArray(value.operations) &&
    value.operations.length > 0 &&
    value.operations.every((operation) => TOOL_EFFECT_OPERATIONS.includes(operation as never)) &&
    "reversible" in value &&
    typeof value.reversible === "boolean" &&
    (!("pathFields" in value) ||
      value.pathFields === undefined ||
      isStringArray(value.pathFields)) &&
    (!("urlFields" in value) || value.urlFields === undefined || isStringArray(value.urlFields))
  );
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string" && item.length > 0);
}

function legacySelectors(
  value: ResolvedToolCapability | ToolEffectDeclaration | undefined,
): ToolEffectDeclaration | undefined {
  return isLegacyEffectDeclaration(value) ? value : undefined;
}

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

async function canonicalize(input: string, strict = false): Promise<string> {
  let current = path.resolve(input);
  const missing: string[] = [];
  while (true) {
    try {
      const existing = await realpath(current);
      return path.join(existing, ...missing.reverse());
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT") {
        if (strict) throw error;
        return current;
      }
      if (strict) {
        try {
          if ((await lstat(current)).isSymbolicLink()) {
            throw new Error("悬空符号链接无法安全解析，已拒绝");
          }
        } catch (inspectionError) {
          if ((inspectionError as NodeJS.ErrnoException).code !== "ENOENT") throw inspectionError;
        }
      }
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(input);
      missing.push(path.basename(current));
      current = parent;
    }
  }
}
