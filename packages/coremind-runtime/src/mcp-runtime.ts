import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import {
  BUILTIN_TOOL_IDS,
  type CoreMindConfig,
  type ToolConfig,
  type ToolEffectDeclaration,
} from "coremind-config";
import type { ArtifactStore, McpAuthentication, ToolCapabilityDeclaration } from "coremind-tools";
import {
  bindMcpAuthentication,
  createMcpHttpClient,
  createMcpStdioClient,
  type ExecutionEnvironment,
  type McpHttpClient,
  type McpListedTool,
  type McpStdioClient,
  type McpStdioToolResult,
} from "coremind-tools/internal";
import { fingerprintEffectReceiptValue } from "./effect-receipt-binding.js";
import { CoreMindError } from "./errors.js";
import type { SecretResolver } from "./provider.js";
import type { CoreMindToolDefinition, JsonObjectSchema } from "./public-tool.js";

type McpToolConfig = Extract<ToolConfig, { mcp: unknown }>;
type McpServerConfig = NonNullable<CoreMindConfig["mcp"]>["servers"][string];

export interface McpHostOperation {
  name: string;
  args: Record<string, unknown>;
  effect: ToolEffectDeclaration;
  capability: ToolCapabilityDeclaration;
  approvalDescription: string;
  invoke(): Promise<McpStdioToolResult>;
}

export interface PreparedMcpTool {
  definition: CoreMindToolDefinition;
  approvalDescription: string;
  readonly authorization: Readonly<Record<string, unknown>>;
  exposure?: "direct" | "deferred";
}

export interface McpRunOptions {
  config: CoreMindConfig;
  configDir: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  secretResolver?: SecretResolver;
  mcpAuthentication?: McpAuthentication;
  environment: ExecutionEnvironment;
  signal?: AbortSignal;
  artifactStore: ArtifactStore;
}

interface PrepareMcpTools {
  agentName: string;
  executionId: string;
  signal?: AbortSignal;
  executeHost(operation: McpHostOperation): Promise<McpStdioToolResult>;
  reservedToolNames?: readonly string[];
  onToolsChanged?: (sourceIdentity: string) => void;
}

const BASE_ENVIRONMENT_KEYS = [
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "WINDIR",
  "COMSPEC",
  "TEMP",
  "TMP",
  "TMPDIR",
  "HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TERM",
];
const HOST_CAPABILITY: ToolCapabilityDeclaration = {
  effect: "process",
  replay: "unknown",
  concurrency: "run_serial",
  checkpoint: "unsupported",
  durability: "critical",
};

/** 仅持有本 Run 的私有连接；连接与目录动作仍须由宿主完整 Harness 准入。 */
export function createMcpRun(options: McpRunOptions) {
  const controller = new AbortController();
  const owners = new Set<McpStdioClient | McpHttpClient>();
  const executions = new Map<string, { agentName: string; promise: Promise<PreparedMcpTool[]> }>();
  const refreshes = new Map<string, () => Promise<PreparedMcpTool[] | undefined>>();
  let closed = false;
  let closing: Promise<void> | undefined;

  const assertOpen = (signal?: AbortSignal): void => {
    if (closed) throw new CoreMindError("tool_execution_failed", "本 Run 的本地服务已经关闭");
    signal?.throwIfAborted();
  };

  const prepareExecution = async (request: PrepareMcpTools): Promise<PreparedMcpTool[]> => {
    const signal = AbortSignal.any([
      controller.signal,
      ...(options.signal ? [options.signal] : []),
      ...(request.signal ? [request.signal] : []),
    ]);
    assertOpen(signal);
    const agent = options.config.agents[request.agentName];
    if (!agent) throw new CoreMindError("unknown_agent", "本地服务准备引用了未知 Agent");
    const effective = (agent.tools?.length ?? 0) > 0 ? agent.tools! : (options.config.tools ?? []);
    const selected = structuredClone(
      effective.filter((tool): tool is McpToolConfig => "mcp" in tool),
    );
    const grouped = new Map<string, McpToolConfig[]>();
    for (const tool of selected) {
      if (!options.config.mcp?.servers[tool.mcp.server])
        throw new CoreMindError("invalid_tool", "本地工具引用了未知服务");
      const group = grouped.get(tool.mcp.server) ?? [];
      if (group.some((previous) => previous.mcp.tool === tool.mcp.tool))
        throw new CoreMindError("invalid_tool", "同一 Agent 重复选择了本地服务工具");
      group.push(tool);
      grouped.set(tool.mcp.server, group);
    }
    const reserved = new Set<string>([...BUILTIN_TOOL_IDS, ...(request.reservedToolNames ?? [])]);
    const groups: PreparedMcpTool[][] = [];
    const updates: (() => Promise<boolean>)[] = [];
    const resources = agent.mcpResources ?? {};
    const serverNames = new Set([
      ...grouped.keys(),
      ...Object.keys(resources).filter((name) => resources[name]!.length > 0),
    ]);
    for (const serverName of serverNames) {
      const resourceTools: PreparedMcpTool[] = [];
      const selections = grouped.get(serverName) ?? [];
      const resourceUris = [...(resources[serverName] ?? [])];
      const configuredServer = options.config.mcp?.servers[serverName];
      if (!configuredServer) throw new CoreMindError("invalid_tool", "MCP 引用了未知服务");
      const server = structuredClone(configuredServer);
      if (resourceUris.length > 0 && server.transport !== "streamable-http")
        throw new CoreMindError("invalid_tool", "资源授权仅支持 Streamable HTTP 服务");
      const identity = await identifyServer(serverName, server);
      assertOpen(signal);
      const target = freezeJson({ ...identity.target, serverIdentity: identity.sha256 });
      const connectName = alias("connect", serverName, identity.sha256);
      const listName = alias("list", serverName, identity.sha256);
      for (const name of [connectName, listName]) {
        if (reserved.has(name))
          throw new CoreMindError("invalid_tool", "本地服务操作与已有工具冲突");
        reserved.add(name);
      }
      let client: McpStdioClient | McpHttpClient | undefined;
      let directoryVersion = 0;
      const catalogs = new WeakMap<
        McpStdioClient | McpHttpClient,
        Promise<readonly McpListedTool[]>
      >();
      const onToolsChanged = () => {
        if (selections.length === 0) return;
        directoryVersion++;
        if (client) catalogs.delete(client);
        request.onToolsChanged?.(identity.sha256);
      };
      let connection: Promise<McpStdioClient | McpHttpClient> | undefined;
      let closingExpired: Promise<void> | undefined;
      const connect = (): Promise<McpStdioClient | McpHttpClient> => {
        if (client && "sessionExpired" in client && client.sessionExpired) {
          const expired = client;
          closingExpired = expired.close().then(() => {
            owners.delete(expired);
          });
          client = undefined;
          connection = undefined;
        }
        if (connection) return connection;
        connection = (async () => {
          if (closingExpired) await closingExpired;
          assertOpen(signal);
          let created: McpStdioClient | McpHttpClient | undefined;
          await request.executeHost({
            name: connectName,
            args: { ...target, operation: "connect" },
            effect: {
              operations: [server.transport === "stdio" ? "process" : "network"],
              reversible: false,
            },
            capability: {
              ...HOST_CAPABILITY,
              effect: server.transport === "stdio" ? "process" : "network",
              concurrency: server.transport === "stdio" ? "run_serial" : "parallel",
              checkpoint: server.transport === "stdio" ? "unsupported" : "none",
            },
            approvalDescription: describeTarget(target, "建立连接"),
            invoke: async () => {
              assertOpen(signal);
              if (server.transport === "stdio" && "command" in target) {
                const { env, sensitiveValues } = await resolveEnvironment(server, options);
                assertOpen(signal);
                if ((await identifyServer(serverName, server)).sha256 !== identity.sha256)
                  throw new CoreMindError(
                    "tool_capability_conflict",
                    "本地服务目标在批准后发生变化",
                  );
                assertOpen(signal);
                created = createMcpStdioClient({
                  command: target.command,
                  args: target.argv,
                  cwd: target.cwd,
                  env,
                  runEnvironment: options.environment,
                  signal,
                  protocolVersion: server.protocolVersion ?? "legacy",
                  sensitiveValues,
                  artifactStore: options.artifactStore,
                  onToolsChanged,
                });
              } else if (server.transport === "streamable-http" && "url" in target) {
                if (server.oauth && !options.mcpAuthentication)
                  throw new CoreMindError("mcp_auth_required", "需要宿主显式发起 MCP 授权");
                const authentication = server.oauth
                  ? bindMcpAuthentication(
                      options.mcpAuthentication!,
                      serverName,
                      identity.sha256,
                      options.environment,
                    )
                  : undefined;
                const { headers, sensitiveValues } = await resolveHeaders(server, options);
                assertOpen(signal);
                created = createMcpHttpClient({
                  url: server.url,
                  authentication,
                  headers,
                  allowedAddresses: server.allowedAddresses,
                  allowedResourceUris: resourceUris,
                  runEnvironment: options.environment,
                  signal,
                  protocolVersion: server.protocolVersion ?? "legacy",
                  sensitiveValues,
                  artifactStore: options.artifactStore,
                  onToolsChanged,
                });
              } else throw new CoreMindError("invalid_tool", "MCP 服务类型与身份不一致");
              // 在第一个连接 await 前登记，初始化失败和并发关闭也能找到自有资源。
              client = created;
              owners.add(created);
              await created.connect(signal);
              assertOpen(signal);
              return {
                text: "本地服务连接已建立",
                details: {
                  mcp: {
                    server: serverName,
                    serverIdentity: identity.sha256,
                    status: "connected",
                    environment: created.environmentSummary,
                  },
                },
              };
            },
          });
          assertOpen(signal);
          if (!created)
            throw new CoreMindError("tool_execution_failed", "宿主没有执行已准入的连接动作");
          return created;
        })();
        return connection;
      };
      if (selections.length > 0) {
        const readCatalog = async (
          connectedClient: McpStdioClient | McpHttpClient,
        ): Promise<readonly McpListedTool[]> => {
          let catalog: readonly McpListedTool[] | undefined;
          await request.executeHost({
            name: listName,
            args: { ...target, operation: "list", tools: selections.map((tool) => tool.mcp.tool) },
            effect: {
              operations: [server.transport === "stdio" ? "external" : "network"],
              reversible: false,
            },
            capability: {
              ...HOST_CAPABILITY,
              effect: server.transport === "stdio" ? "external" : "network",
              concurrency: server.transport === "stdio" ? "run_serial" : "parallel",
              checkpoint: server.transport === "stdio" ? "unsupported" : "none",
            },
            approvalDescription: describeTarget(target, "读取工具目录"),
            invoke: async () => {
              assertOpen(signal);
              catalog = await connectedClient.listTools(signal);
              assertOpen(signal);
              return {
                text: "本地工具目录已读取",
                details: {
                  mcp: {
                    server: serverName,
                    serverIdentity: identity.sha256,
                    toolCount: catalog.length,
                  },
                },
              };
            },
          });
          assertOpen(signal);
          if (!catalog)
            throw new CoreMindError("tool_execution_failed", "宿主没有执行已准入的目录动作");
          return catalog;
        };
        const getCatalog = (owner: McpStdioClient | McpHttpClient) => {
          let pending = catalogs.get(owner);
          if (!pending) {
            pending = readCatalog(owner);
            catalogs.set(owner, pending);
          }
          return pending;
        };
        const group: PreparedMcpTool[] = [];
        groups.push(group);
        const aliases = new Set<string>();
        let publishedVersion = -1;
        const update = async () => {
          if (publishedVersion === directoryVersion) return false;
          const version = directoryVersion;
          const prepared: PreparedMcpTool[] = [];
          const connectedClient = await connect();
          const listedTools = await getCatalog(connectedClient);
          for (const selection of selections) {
            const matches = listedTools.filter((tool) => tool.name === selection.mcp.tool);
            if (matches.length === 0 && publishedVersion >= 0) continue;
            if (matches.length !== 1)
              throw new CoreMindError("invalid_tool", "本地服务目录缺少唯一的已选择工具");
            const listed = matches[0]!;
            const authorization = freezeJson({
              ...target,
              tool: listed.name,
              schemaSha256: listed.schemaSha256,
              definitionSha256: fingerprintEffectReceiptValue(listed.definition),
              effect: selection.effect,
              capability: selection.capability,
            });
            const name = alias(
              serverName,
              listed.name,
              fingerprintEffectReceiptValue(authorization),
            );
            if (reserved.has(name) && !aliases.has(name))
              throw new CoreMindError("invalid_tool", "本地工具别名与已有工具冲突");
            reserved.add(name);
            aliases.add(name);
            const approvalDescription = describeTarget(
              authorization,
              `调用原始工具 ${listed.name}`,
            );
            prepared.push({
              authorization,
              approvalDescription,
              ...(selection.exposure ? { exposure: selection.exposure } : {}),
              definition: {
                name,
                description: `${listed.description || listed.name}（本地服务 ${serverName} / ${listed.name}）`,
                parameters: structuredClone(listed.inputSchema) as JsonObjectSchema,
                effect: selection.effect,
                capability: selection.capability,
                execute: async (args, context) => {
                  const callSignal = AbortSignal.any([
                    signal,
                    ...(context.signal ? [context.signal] : []),
                  ]);
                  assertOpen(callSignal);
                  if (version !== directoryVersion)
                    throw new CoreMindError(
                      "tool_capability_conflict",
                      "调用引用了已经撤回的工具目录",
                    );
                  let owner = connectedClient;
                  let snapshot = listed;
                  if (server.transport === "streamable-http") {
                    owner = await waitForMcpConnection(connect(), callSignal);
                    if (owner !== connectedClient) {
                      const current = await waitForMcpConnection(getCatalog(owner), callSignal);
                      const next = current.find((tool) => tool.name === listed.name);
                      if (
                        !next ||
                        fingerprintEffectReceiptValue(next.definition) !==
                          authorization.definitionSha256
                      )
                        throw new CoreMindError(
                          "tool_capability_conflict",
                          "重新连接后的工具定义与原批准不一致",
                        );
                      snapshot = next;
                    }
                    assertOpen(callSignal);
                  }
                  try {
                    return await owner.callTool(snapshot, args, callSignal);
                  } catch (error) {
                    const code = error instanceof Error && "code" in error ? error.code : undefined;
                    if (selection.capability.replay === "safe") throwMcpReadError(error);
                    // 该写入已经交给传输，无法区分未提交与回执丢失。
                    if (
                      listed.outputSchema !== undefined &&
                      selection.capability.effect !== "none" &&
                      selection.capability.replay === "unsafe" &&
                      !callSignal.aborted &&
                      (code === "mcp_protocol_error" ||
                        code === "mcp_transport_error" ||
                        code === "mcp_http_request_failed")
                    ) {
                      throw new CoreMindError(
                        "tool_execution_failed",
                        "MCP 写入未取得有效回执，业务结果待确认",
                      );
                    }
                    throw error;
                  }
                },
              },
            });
          }
          if (version !== directoryVersion)
            throw new CoreMindError("tool_capability_conflict", "目录读取期间服务变更了声明");
          group.splice(0, group.length, ...prepared);
          publishedVersion = version;
          return true;
        };
        await update();
        updates.push(update);
      }
      groups.push(resourceTools);
      for (const operation of [
        "resources/list",
        "resources/templates/list",
        "resources/read",
      ] as const) {
        if (resourceUris.length === 0) break;
        const capability: ToolCapabilityDeclaration = {
          effect: "network",
          replay: "unknown",
          concurrency: "parallel",
          checkpoint: "none",
          durability: "critical",
        };
        const authorization = freezeJson({ ...target, operation, resourceUris, capability });
        const name = alias(
          serverName,
          operation.replaceAll("/", "_"),
          fingerprintEffectReceiptValue(authorization),
        );
        if (reserved.has(name)) throw new CoreMindError("invalid_tool", "MCP 资源工具别名冲突");
        reserved.add(name);
        const read = operation === "resources/read";
        resourceTools.push({
          authorization,
          approvalDescription: describeTarget(authorization, `资源操作 ${operation}`),
          definition: {
            name,
            description: `MCP 资源 ${operation}（服务 ${serverName}；仅当前 Agent 精确授权 URI）`,
            parameters: {
              type: "object",
              properties: read ? { uri: { type: "string", enum: resourceUris } } : {},
              ...(read ? { required: ["uri"] } : {}),
              additionalProperties: false,
            },
            effect: { operations: ["network"], reversible: false },
            capability,
            execute: async (args, context) => {
              const callSignal = AbortSignal.any([
                signal,
                ...(context.signal ? [context.signal] : []),
              ]);
              assertOpen(callSignal);
              if (
                args === null ||
                typeof args !== "object" ||
                Array.isArray(args) ||
                Object.keys(args).some((key) => !read || key !== "uri") ||
                (read && (typeof args.uri !== "string" || !resourceUris.includes(args.uri)))
              )
                throw new CoreMindError(
                  "invalid_tool",
                  "MCP 资源参数不在当前 Agent 的精确授权范围内",
                );
              // 连接属于执行；单个调用取消只结束自己的等待，不撤销其他合法调用。
              const resourceClient = (await waitForMcpConnection(
                connect(),
                callSignal,
              )) as McpHttpClient;
              assertOpen(callSignal);
              if (operation === "resources/list")
                return resourceClient.listResources(callSignal).catch(throwMcpReadError);
              if (operation === "resources/templates/list")
                return resourceClient.listResourceTemplates(callSignal).catch(throwMcpReadError);
              return resourceClient
                .readResource(args.uri as string, callSignal)
                .catch(throwMcpReadError);
            },
          },
        });
      }
    }
    refreshes.set(request.executionId, async () => {
      let changed = false;
      for (const update of updates) if (await update()) changed = true;
      return changed ? groups.flat() : undefined;
    });
    return groups.flat();
  };

  return {
    async refresh(executionId: string): Promise<PreparedMcpTool[] | undefined> {
      assertOpen();
      const updated = await refreshes.get(executionId)?.();
      if (updated) executions.get(executionId)!.promise = Promise.resolve(updated);
      return updated;
    },
    prepare(request: PrepareMcpTools): Promise<PreparedMcpTool[]> {
      if (closed)
        return Promise.reject(
          new CoreMindError("tool_execution_failed", "本 Run 的本地服务已经关闭"),
        );
      const existing = executions.get(request.executionId);
      if (existing) {
        return existing.agentName === request.agentName
          ? existing.promise
          : Promise.reject(
              new CoreMindError("tool_capability_conflict", "同一执行身份不能改绑 Agent"),
            );
      }
      const promise = prepareExecution(request);
      executions.set(request.executionId, { agentName: request.agentName, promise });
      return promise;
    },
    close(): Promise<void> {
      if (closing) return closing;
      closed = true;
      controller.abort("本 Run 的本地服务关闭");
      closing = Promise.allSettled(
        [...owners].map((client) => Promise.resolve().then(() => client.close())),
      ).then((results) => {
        const failures = results.filter(
          (result): result is PromiseRejectedResult => result.status === "rejected",
        );
        if (failures.length > 0)
          throw Object.assign(
            new CoreMindError("environment_terminate_failed", "本 Run 的本地服务未全部完成关闭"),
            { cause: new AggregateError(failures.map((result) => result.reason)) },
          );
      });
      return closing;
    },
  };
}

export async function identifyServer(serverName: string, server: McpServerConfig) {
  if (server.transport === "streamable-http") {
    let url: URL;
    try {
      url = new URL(server.url);
    } catch {
      throw new CoreMindError("invalid_tool", "MCP HTTP URL 无效");
    }
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new CoreMindError(
        "invalid_tool",
        "MCP HTTP URL 必须是无凭据、查询和片段的固定 HTTP(S) 目标",
      );
    const target = {
      server: serverName,
      transport: server.transport,
      url: url.href,
      headerReferences: Object.fromEntries(
        Object.entries(server.headers ?? {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      ),
      allowedAddresses: [...(server.allowedAddresses ?? [])].sort(),
      protocolVersion: server.protocolVersion ?? "legacy",
      ...(server.oauth
        ? {
            oauth: {
              issuer: server.oauth.issuer,
              clientId: server.oauth.clientId,
              scopes: [...server.oauth.scopes].sort(),
              allowedAddresses: [...(server.oauth.allowedAddresses ?? [])].sort(),
            },
          }
        : {}),
    };
    return { target, sha256: fingerprintEffectReceiptValue(target) };
  }
  if (!path.isAbsolute(server.command) || !path.isAbsolute(server.cwd))
    throw new CoreMindError("invalid_tool", "本地服务命令与工作目录必须为绝对路径");
  const command = await realpath(server.command);
  const cwd = await realpath(server.cwd);
  if (!(await stat(command)).isFile() || !(await stat(cwd)).isDirectory())
    throw new CoreMindError("invalid_tool", "本地服务目标不是程序文件或工作目录");
  const scripts: Array<{ argumentIndex: number; path: string; sha256: string }> = [];
  for (const [argumentIndex, argument] of (server.args ?? []).entries()) {
    const candidate =
      argument.startsWith("-") && argument.includes("=")
        ? argument.slice(argument.indexOf("=") + 1)
        : argument;
    if (
      candidate.startsWith("-") ||
      !/\.(?:[cm]?js|py|pyw|sh|bash|rb|pl|ps1|cmd|bat)$/iu.test(candidate)
    )
      continue;
    const script = await realpath(path.resolve(cwd, candidate));
    if (!(await stat(script)).isFile())
      throw new CoreMindError("invalid_tool", "本地服务脚本不是普通文件");
    scripts.push({ argumentIndex, path: script, sha256: await hashFile(script) });
  }
  const target = {
    server: serverName,
    command,
    commandSha256: await hashFile(command),
    argv: [...(server.args ?? [])],
    cwd,
    scripts,
    envReferences: structuredClone(server.env ?? {}),
    protocolVersion: server.protocolVersion ?? "legacy",
  };
  return { target, sha256: fingerprintEffectReceiptValue(target) };
}

async function hashFile(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}

async function resolveEnvironment(
  server: Extract<McpServerConfig, { transport: "stdio" }>,
  options: McpRunOptions,
) {
  const env: Record<string, string> = Object.create(null);
  const hostValue = (name: string) =>
    process.platform === "win32"
      ? Object.entries(options.env).find(([key]) => key.toUpperCase() === name.toUpperCase())?.[1]
      : options.env[name];
  for (const name of BASE_ENVIRONMENT_KEYS) {
    const value = hostValue(name);
    if (value !== undefined && !value.startsWith("()")) env[name] = value;
  }
  const sensitiveValues: string[] = [];
  for (const [name, reference] of Object.entries(server.env ?? {})) {
    let value: string | undefined;
    try {
      value =
        "env" in reference
          ? hostValue(reference.env)
          : await options.secretResolver?.resolve(reference.secretRef);
    } catch {
      throw new CoreMindError("secret_reference_unresolved", "本地服务环境引用无法解析");
    }
    if (typeof value !== "string" || value.trim().length === 0)
      throw new CoreMindError("secret_reference_unresolved", "本地服务环境引用为空或无法解析");
    if (process.platform === "win32") {
      for (const key of Object.keys(env))
        if (key.toUpperCase() === name.toUpperCase()) delete env[key];
    }
    env[name] = value;
    sensitiveValues.push(value);
  }
  return { env, sensitiveValues };
}

async function resolveHeaders(
  server: Extract<McpServerConfig, { transport: "streamable-http" }>,
  options: McpRunOptions,
) {
  const headers: Record<string, string> = Object.create(null);
  const sensitiveValues: string[] = [];
  for (const [name, reference] of Object.entries(server.headers ?? {})) {
    let value: string | undefined;
    try {
      value =
        typeof reference === "string"
          ? reference
          : "env" in reference
            ? options.env[reference.env]
            : await options.secretResolver?.resolve(reference.secretRef);
    } catch {
      throw new CoreMindError("secret_reference_unresolved", "MCP HTTP Header 引用无法解析");
    }
    if (
      typeof value !== "string" ||
      value.trim().length === 0 ||
      /[\r\n]/u.test(value) ||
      value.includes("\0")
    )
      throw new CoreMindError(
        "secret_reference_unresolved",
        "MCP HTTP Header 引用为空、无效或无法解析",
      );
    const headerValue = value.trim();
    headers[name] = headerValue;
    if (typeof reference !== "string") {
      sensitiveValues.push(value, headerValue);
      const token =
        name.toLowerCase() === "authorization"
          ? /^(?:Bearer|Basic)\s+(.+)$/iu.exec(headerValue)?.[1]
          : undefined;
      if (token) sensitiveValues.push(token);
    }
  }
  return { headers, sensitiveValues };
}

function throwMcpReadError(error: unknown): never {
  if (error instanceof Error && "code" in error && error.code === "mcp_http_session_expired")
    throw new CoreMindError("tool_execution_failed", "远程会话已结束，本次读取未完成");
  throw error;
}

function waitForMcpConnection<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

function alias(server: string, tool: string, sha256: string): string {
  const short = (value: string, length: number) =>
    value.replace(/[^A-Za-z0-9_-]/gu, "_").slice(0, length);
  return `mcp_${short(server, 8)}_${short(tool, 12)}_${sha256.slice(0, 32)}`;
}

function describeTarget(target: Record<string, unknown>, action: string): string {
  if (typeof target.url === "string")
    return `${action}：${String(target.server)}；HTTP ${target.url}；身份 ${String(target.serverIdentity)}`;
  return `${action}：${String(target.server)}；程序 ${String(target.command)}；目录 ${String(target.cwd)}；身份 ${String(target.serverIdentity)}`;
}

function freezeJson<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) freezeJson(item);
    Object.freeze(value);
  }
  return value;
}
