# CoreMind Python SDK

Python SDK 通过本地 stdio JSON-RPC 调用与 TypeScript/CLI 相同的 Node Runtime，不维护第二套 Agent Loop。

**待发布的聊天默认值。** 同步和异步客户端的 `chat("你好")` 使用项目的 `defaultAgent`，省略该配置时使用 `agents` 中的第一个 Agent。需要固定沿用 `main` 的项目请显式传 `agent="main"`。v1 和 v2 的 Worker 在初始化时通过 `defaultChatAgent:<名称>` 公布默认值；使用未公布该能力的兼容 Worker 时，SDK 沿用 `main`。

**Unreleased chat default.** Both Python clients use the project's `defaultAgent` for `chat("Hello")`, falling back to the first entry in `agents`. Pass `agent="main"` to keep selecting `main` explicitly. The v1 and v2 Worker advertise the selected name as `defaultChatAgent:<name>` during initialization. Compatible Workers that omit this capability retain the previous `main` default.

通过 PyPI 安装 [`coremind-ai==2.3.0`](https://pypi.org/project/coremind-ai/2.3.0/)。运行需要 Python ≥ 3.10，以及可从 `PATH` 找到的 Node.js ≥ 22.19.0。wheel 已包含对应 Node Worker。参阅[Python SDK 指南](https://github.com/Eclipseic1848/CoreMind/tree/main/docs/modules/embed-coremind-python)、[2.2→2.3 迁移指南](https://eclipseic1848.github.io/CoreMind/migrations/2.2-to-2.3.zh-CN.html)和[2.3.0 发布说明](https://github.com/Eclipseic1848/CoreMind/blob/main/docs/release/notes/v2.3.0.md)。

```bash
python -m pip install "coremind-ai==2.3.0"
```

可用 `CoreMindClient(..., protocol_version="2.0")` 显式启用 Protocol v2；默认仍为 v1。v2 的 `run`、`chat` 和 `resume_run` 返回 `RunHandle`，调用方必须提供或由 SDK 预生成稳定 `run_id`；随后使用 `events(run_id, after_sequence=...)`、`query(run_id)` 与 `control(command)` 读取事件、投影和提交持久控制。`cursor_expired` 的 Projection snapshot 与新 cursor 可从 `ProtocolError.details` 读取。同步与异步客户端使用相同合同。

配置驱动的委派通过同一个 bundled Node Worker 执行：v1 `run` 的结构化结果包含 `childRuns`，v2 的 `events()` 返回带父子身份的 `fact.delegation`，`query()` 返回同源 Child Run tree 与 Recovery。Python SDK 不提供脱离活动父 Run 的 spawn、list、resume 或 detach 入口。

Protocol v2 不开放 Python callable 注册；改用 `register_tool_definition()` 注册声明式 Schema/Effect/Capability，从 `received_tool_calls` 读取调用、从 `received_tool_cancellations` 读取取消，再用 `submit_tool_result()` 显式回传。Checkpoint 使用 `checkpoint_list/create/diff/restore`，恢复必须提交 `diff` 返回的当前文件身份。两类能力都由随包 Node Runtime 执行，Python 不读取私有数据库或复制状态机。`2.3.0` 仍默认使用 v1，并显式支持 v2；当前没有批准的 v1 移除时间表，任何移除都需要独立、版本化的弃用决策。

从 1.4.0 起，同步和异步客户端提供 `task_start`、`task_query`、`task_resume`、`task_cancel`、`task_next_wake`、`task_wake` 和会话树、分支、fork 方法；须显式启用 Protocol v2。可信 Node 宿主通过 `runStdioWorker` 注册定义，Python 只传定义 ID 与 JSON；默认 Worker 不开放未注册任务。组合用法见[任务与会话指南](https://github.com/Eclipseic1848/CoreMind/blob/main/docs/modules/embed-coremind-python/GUIDE.zh-CN.md)。

Python 包随 bundled worker 一起携带由 TypeScript 唯一 Error Contract 生成的只读 `ERROR_CODES`。可用 `error_code_info(code)` 查询终态、取消、重试、人工处置和兼容 Run 状态；`ProtocolError.error_info` 自动提供同一分类。未登记的 Python SDK 自有码会在仓库 CI 中失败，未知外部错误仍收敛为 `unclassified_error`。

同步和异步客户端都提供 `resume_run(run_id, input=None)`。它只恢复 Node Runtime 判定为安全的暂停或意外中断运行，不会绕过配置指纹、输入一致性、Effect Receipt 或副作用核对。显式 Loop 的状态序列和终态与 TypeScript SDK 保持一致。

Install [`coremind-ai==2.3.0`](https://pypi.org/project/coremind-ai/2.3.0/) from PyPI using the command above. The wheel requires Python 3.10+ and Node.js 22.19.0+ on `PATH` and bundles the matching Worker. See the [Python SDK guide](https://github.com/Eclipseic1848/CoreMind/tree/main/docs/modules/embed-coremind-python), the [2.2 to 2.3 migration guide](https://eclipseic1848.github.io/CoreMind/migrations/2.2-to-2.3.en.html), and the [2.3.0 release notes](https://github.com/Eclipseic1848/CoreMind/blob/main/docs/release/notes/v2.3.0.md).

Both clients expose `resume_run(run_id, input=None)`. It resumes only paused or interrupted runs that pass the shared runtime checks, including configuration fingerprints and effect reconciliation. Explicit Loop state order and terminal results match the TypeScript SDK.

Use `CoreMindClient(..., protocol_version="2.0")` to opt into Protocol v2; v1 remains the default. v2 returns a `RunHandle` and exposes cursor-based `events`, Projection `query`, and durable `control` calls through the same bundled Node runtime. Controlled cursor recovery details are available on `ProtocolError.details`.

Configured delegation runs through that same bundled Node Worker. A v1 `run` result includes structured `childRuns`; v2 `events()` exposes identity-bearing `fact.delegation` records, while `query()` returns the same-source Child Run tree and Recovery. The Python SDK does not add standalone spawn, list, resume, or detach entry points.

Protocol v2 does not accept Python callable registration. Use `register_tool_definition()` for declarative tools, consume `received_tool_calls` and `received_tool_cancellations`, and return results explicitly with `submit_tool_result()`. Checkpoint operations are exposed through `checkpoint_list/create/diff/restore`, with compare-and-swap file identity required for restore. Both paths remain authoritative in the bundled Node runtime. Version `2.3.0` keeps v1 as the default and supports explicit v2 opt-in. No v1 removal schedule is approved; removal requires a separate, versioned deprecation decision.

Since version 1.4.0, both clients have supported task start/query/resume/cancel/next-wake/wake and session tree/branch/fork methods with explicit Protocol v2. Trusted Node hosts register definitions through `runStdioWorker`; Python sends definition IDs and JSON only, and the default Worker rejects unregistered tasks. See the [task and session guide](https://github.com/Eclipseic1848/CoreMind/blob/main/docs/modules/embed-coremind-python/GUIDE.en.md).

The Python package ships a read-only `ERROR_CODES` artifact generated from the single TypeScript Error Contract. Use `error_code_info(code)` for terminality, cancellation, retry, human-action, and compatibility Run classifications; `ProtocolError.error_info` exposes the same entry. CI rejects unregistered Python-owned codes, and unknown external failures still converge to `unclassified_error`.

Protocol v1 的 `run`、`chat` 和 `resume_run` 完成后返回 `snapshot`：它是与 CLI JSONL、TypeScript SDK 相同的纯 JSON 权威快照。SDK 会校验 schemaVersion、runId 和 outcome；不一致时返回 `invalid_run_snapshot`。Protocol v2 的这三个方法先返回 `RunHandle`；后续用 `query(run_id)["projection"]` 读取运行状态、终态和已生成的快照。

Completed Protocol v1 `run`, `chat`, and `resume_run` responses include the same pure-JSON `snapshot` used by CLI JSONL and the TypeScript SDK. The client rejects schemaVersion, runId, or outcome mismatches with `invalid_run_snapshot`. In Protocol v2, those methods first return a `RunHandle`; use `query(run_id)["projection"]` to read the current status, outcome, and any available snapshot.

Protocol v1 的运行结果及 `inspect_run()` 包含 `observability`；Worker 宣告 `localObservability` 能力后，Python SDK 会校验其 schema、Telemetry 模式、脱敏 origin、交付语义、非负计数和 consent 范围，损坏数据返回 `invalid_observability`。Protocol v2 可通过 `query(run_id)["projection"]["observability"]` 读取本地观测。默认 `DISABLED` 时仍可使用本地观测，不会构造 Exporter 或读取外传凭据。

Protocol v1 run results and `inspect_run()` include `observability`. Once the Worker advertises `localObservability`, the Python SDK validates its schema, Telemetry mode, redacted origin, delivery semantics, non-negative counters, and consent scopes; malformed data returns `invalid_observability`. In Protocol v2, read local observations from `query(run_id)["projection"]["observability"]`. They remain available in the default `DISABLED` mode without constructing an Exporter or reading egress credentials.

编码智能体使用同一 Node Runtime 的工具、Checkpoint、Trace 和终态。Python 项目可通过共享评测入口验证目标测试、回归测试、文件和差异；SDK 不在 Python 内重写另一套进程或 Git 执行语义。

Coding agents use the same Node runtime tools, checkpoints, traces, and terminal results. Python projects can validate target tests, regression tests, files, and diffs through the shared evaluation path; the SDK does not reimplement process or Git semantics in Python.

Protocol v1 的 `@client.tool` 必须声明 `effect`。初始化或注册失败时，客户端会先关闭内置 Worker 再返回异常，不会遗留半启动进程。

Protocol v1 `@client.tool` requires an `effect` declaration. Initialization or registration failures close the bundled Worker before the exception is returned, so callers do not need to clean up a partially started process.

发布前执行 `npm run build:python-worker`、`python -X utf8 -m build --wheel python`、Twine 和 `npm run release:check-wheel`。最后一项会在全新虚拟环境中安装 wheel，核对 `coremind.__version__` 与包元数据，并实际启动内置 Worker。

Before release, build the bundled Worker and wheel, run Twine, and run `npm run release:check-wheel`. The final gate installs the wheel in a clean virtual environment, compares `coremind.__version__` with package metadata, and starts the bundled Worker.

## 常驻通知消费（1.2.0 发布线）

四个公开 `received_*` list 默认继续完整保留。同步 `client.drain_notifications()` 或异步 `await client.drain_notifications()` 原子返回 `NotificationHistory`，包含 `events`、`tool_calls`、`tool_cancellations`、`verification_requests` 全部四桶，并原位清空原 list。每桶接收顺序与完整 Mapping 字段保持，返回新 list 但浅共享元素；不提供跨桶全局交错顺序。SDK 自己的 append 与 drain 共享短锁；外部直接并发修改 list 不在保证内。

消费或留存整个 batch，不能只取 events 后丢弃待处理工具/取消/验收。drain 不发 RPC、不启动 Worker，可在 start 前和 close 后取走已有历史；它不是服务端 ack，不回答审批、执行工具或提交验收，也不清 callback 队列、不改变过载错误。MCP 授权通知仍只走专用 handler，不进入四桶。单次取走全客户端当前批次，可以混多个 runId，宿主按各自身份分发。复制为 O(N)，async 本地直接执行而不使用可被取消的后台消费线程；不承诺自动容量上限，常驻消费者应规律处理并释放自己已消费的批次。

Protocol v2 的 `events(run_id, after_sequence=...)` 是独立的 durable 补读面。只在处理页成功后，按该 runId 保存返回的 `nextCursor`；**live 通知的 sequence 不是 durable cursor**，不能混用或加一推算。drain 不推进 cursor，空页也不代表终态。durable events 并不承诺原样重放专用 tool_call/tool_cancel/verification 通知；它不能代替尚待宿主应答的四桶。完整 sync/async 和四桶留存示例见[中文指南](https://github.com/Eclipseic1848/CoreMind/blob/main/docs/modules/embed-coremind-python/GUIDE.zh-CN.md#常驻通知消费12-开发线)。

All four public `received_*` lists retain notifications by default. `client.drain_notifications()` and `await async_client.drain_notifications()` atomically return a `NotificationHistory` with events, tool_calls, tool_cancellations, and verification_requests, clearing the existing lists in place. Order is preserved within each bucket; result lists are new but Mapping elements remain shallow references. There is no cross-bucket global ordering guarantee. SDK append and drain share a short lock; direct concurrent external list mutation is outside that contract.

Process or retain the entire batch. Taking it is not a server acknowledgement, does not answer approvals/tools/verification, does not clear callback queues or overload errors, and does not advance durable cursors. The method starts no Worker or RPC and works before start or after close. MCP authorization stays in its dedicated handler. Batches may contain several runIds; route them by identity. Copying is O(N), runs locally even in the async client, and is not an automatic capacity limit. For v2 catch-up, save the events page’s `nextCursor` separately per runId only after processing; live notification sequence values are a different domain. Empty pages do not prove terminal state, and durable events do not promise replay of every dedicated host notification. See the [English guide](https://github.com/Eclipseic1848/CoreMind/blob/main/docs/modules/embed-coremind-python/GUIDE.en.md#long-lived-notification-consumption-12-development).

## 项目脚本加载信任（1.2.0 发布线）

`CoreMindClient` 和 `AsyncCoreMindClient` 默认不信任配置脚本。对已审查的项目显式传 `trust_project_code=True`；只接受 bool，字符串不表示同意。这允许脚本及依赖按宿主权限加载，不允许工具绕过原审批或 deny。两种协议都要求 Worker 宣告 `projectCodeTrust`；旧 Worker 缺能力时在 run/chat 前失败，不自动降级。详见 [迁移说明](https://github.com/Eclipseic1848/CoreMind/blob/main/docs/migrations/1.0-to-1.2.zh-CN.md)。

Both clients default to rejecting configured project scripts. Pass `trust_project_code=True` only for reviewed code; the argument accepts booleans only. Loading approval does not bypass tool approvals or deny rules. Both protocols require the Worker capability `projectCodeTrust`; missing capability rejects before run/chat without downgrade. See the [migration](https://github.com/Eclipseic1848/CoreMind/blob/main/docs/migrations/1.0-to-1.2.en.md).

## 1.2.0 历史源码修复说明

未独立发布的 1.1 开发成果并入 1.2.0。公开用户从 1.0.1 直接升级；安装前核对公开可用性，同时更新 SDK 与 bundled Worker，并在停止进程后备份状态。见[中文迁移指南](https://github.com/Eclipseic1848/CoreMind/blob/main/docs/migrations/1.0-to-1.2.zh-CN.md)与[双语发布说明](https://github.com/Eclipseic1848/CoreMind/blob/main/docs/release/notes/v1.2.0.md)。四桶通知 drain 与项目脚本加载信任保留各自边界；正式发布必须取得绑定最终提交的资格与公开回装证据。

Unpublished 1.1 development is included in the 1.2.0 release line. Upgrade directly from 1.0.1 after confirming public availability; stop processes, back up state, and align SDK and bundled Worker. See the [English migration guide](https://github.com/Eclipseic1848/CoreMind/blob/main/docs/migrations/1.0-to-1.2.en.md) and [bilingual release notes](https://github.com/Eclipseic1848/CoreMind/blob/main/docs/release/notes/v1.2.0.md). Four-bucket notification draining and project-script loading trust retain their separate boundaries. Formal publication requires qualification and public reinstall evidence bound to the final commit.

1.2.0 源码支持显式 v2 MCP 交互认证：设置 `mcp_auth_handler`，调用 `mcp_login`、`mcp_cancel_auth`、`mcp_logout`。sync handler 在发起线程，async handler 在原 loop；取消会向 Node 发送原事务 cancel 并等待收尾。凭据默认只在 Node 宿主内存，不进入 `received_events` 或 Python 消息；无 handler、v1、旧 Worker 或缺能力明确拒绝。详见[Python 指南](https://github.com/Eclipseic1848/CoreMind/blob/main/docs/modules/embed-coremind-python/GUIDE.zh-CN.md)。真实外部认证服务互通未验证。

The 1.2.0 source supports explicit v2 MCP authentication through `mcp_auth_handler` and `mcp_login/mcp_cancel_auth/mcp_logout`. Sync handlers run on the caller's thread; async handlers use the original loop. Cancellation sends the owned Node transaction's cancel and joins cleanup. Credentials stay in Node memory by default, outside `received_events` and Python messages. Missing handlers, v1, old Workers, or missing capability reject explicitly. See the [Python guide](https://github.com/Eclipseic1848/CoreMind/blob/main/docs/modules/embed-coremind-python/GUIDE.en.md). External-service interoperability remains unverified.

修复正常拒绝项目脚本后的 SDK 关闭：仅对入口检查完成且尚未创建 Runtime 的明确拒绝保留原静止状态；读取或工厂失败，以及此前未静止的执行状态，仍按原保守规则处理。

Fix SDK shutdown after an ordinary project-script denial: preserve the prior quiescent state only when entry inspection has completed and the Runtime has not been created. Read or factory failures and a previously unsettled execution state retain conservative handling.

新 Worker 协商 `resumeOperations` 后，SDK 自动为每次恢复生成操作身份，并在请求结果未知时保留身份供重试。跨进程重试时同时传入 `operation_id` 和 `expected_sequence`；同一次操作必须保留相同参数。详见 [Protocol 合同](https://github.com/Eclipseic1848/CoreMind/blob/main/docs/spec/0.4.x/01-protocol-v2-and-v1-migration.md)。SDK 与 bundled Worker 必须来自同一次构建，协议指纹不匹配会被拒绝。

`event_handler` 在独立单线程中按接收顺序执行，可以调用 SDK。请求返回不保证回调已全部完成，调用方需要自行同步。最多排队 1024 条；过载后 `event_handler_error` 非空并停止接收新的用户回调，已排队回调继续处理，`received_events` 默认完整保留通知；显式 drain 后仅保留自上次 drain 起的新通知，审批及协议响应读取不受阻塞。关闭客户端停止回调投递，不保证排空队列；已进入的用户回调无法强制终止，应自行使用有界等待。

The 1.2.0 source includes these fixes. A negotiated `resumeOperations` capability enables per-operation identity; preserve both `operation_id` and `expected_sequence` for retries across client processes. Use a matching SDK and bundled Worker. Event callbacks run in order on a separate thread; request completion does not imply callback completion. The 1024-entry queue reports overload via `event_handler_error` and stops new callback deliveries while retaining notifications in `received_events`. Notifications are retained by default; explicit drain leaves only new notifications in the public lists. Closing does not drain callbacks or forcibly terminate user code.
