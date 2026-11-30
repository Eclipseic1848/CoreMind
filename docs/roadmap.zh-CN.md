# CoreMind 公开路线图

CoreMind 面向没有智能体开发经验的新手和普通工程师，通过配置、标准 Runtime、受控 Harness/Loop、质量门禁和配套学习材料，帮助用户更快构建可靠的业务智能体。

本路线图用于说明公开版本的能力边界和建设方向，不包含内部排期、验收记录或维护者工作笔记。具体优先级会根据真实用户反馈和社区贡献调整。

## CoreMind `2.3.0`

[本版工程修复与评测](./release/notes/v2.3.0.md)

在自己的项目中先运行最小 Runtime，再按需接入知识、Hindsight 记忆、Skill、工具和本体。CLI 与 SDK 可固定安装 `2.3.0`。三个可选服务可分别安装 `0.1.2`。[GitHub Release](https://github.com/Eclipseic1848/CoreMind/releases/tag/v2.3.0) · [npm CLI](https://www.npmjs.com/package/coremind-cli/v/2.3.0) · [PyPI SDK](https://pypi.org/project/coremind-ai/2.3.0/) · [从 2.2 升级与回退](migrations/2.2-to-2.3.zh-CN.md)

- CLI/TUI、TypeScript SDK、Python SDK 和完整源码三种使用路径。
- 单智能体、多智能体、Workflow 和有预算约束的 Loop。
- Config v2 兼容与显式 Config v3、44 个可配置 Provider 入口（含兼容别名）及自定义兼容端点。
- `ask`、`assisted`、`full` 三档权限，以及路径策略、审批、审计、checkpoint、diff 和恢复。
- 明确的运行结果、预算、Trace、Session、Context 保护、测试、评测和发布门禁。
- 9 个项目模板、5 个离线黄金示例、2 个编码智能体真实缺陷仓库和 25 个能力模块。
- 每个能力模块配套测试、SOP、Skill、中英文指南和示例。
- Windows/Linux 自动化与双平台真实伪终端相结合的验收流程，以及 GitHub、npm、PyPI 和双语文档站同步发布流程。
- Session / Run / Workspace 三个事实域的显式关联、类型化身份、I-1～I-12 不变量检查、输入收据、请求重建和取消收敛。

### 按需接入五项能力

知识、Hindsight 记忆和本体各自安装、部署和更新。Skill 可按审核过的提交固定版本，业务工具可单独注册和更换。[知识](https://pypi.org/project/coremind-knowledge-mcp/0.1.2/) · [Hindsight 记忆](https://pypi.org/project/coremind-memory-mcp/0.1.2/) · [本体](https://pypi.org/project/coremind-ontology-mcp/0.1.2/) · [建设与验收](guide/06-capability-construction.md)

## 2.2.0

[2.2.0 正式发布](https://github.com/Eclipseic1848/CoreMind/releases/tag/v2.2.0) · [公开回装记录](https://github.com/Eclipseic1848/CoreMind/actions/runs/45952019764)

## `2.1.0` 已交付

2.1.0 的公开交付包含八个 npm 包、SDK wheel、三个独立服务 wheel 和源码 ZIP。严格资格记录绑定 2.1.0 的提交、Runtime 包摘要和实际通过认证的 Provider 组合。[正式发布工作流](https://github.com/Eclipseic1848/CoreMind/actions/runs/45754986085) · [回装记录](https://github.com/Eclipseic1848/CoreMind/issues/427) · [严格资格](https://github.com/Eclipseic1848/CoreMind/actions/runs/45739932680)

## `2.0.0` 已交付

该版于 2026-11-25（UTC）发布，知识、记忆和本体服务位于源码示例中。八个 npm 包、Python wheel 和源码 ZIP 已逐件与同一构建清单核对。[2.0.0 Release](https://github.com/Eclipseic1848/CoreMind/releases/tag/v2.0.0) · [1.4→2.0 迁移](migrations/1.4-to-2.0.zh-CN.md) · [发布构建](https://github.com/Eclipseic1848/CoreMind/actions/runs/45558309010) · [公开回装](https://github.com/Eclipseic1848/CoreMind/issues/404#issuecomment-7154981484) · [文档部署](https://github.com/Eclipseic1848/CoreMind/actions/runs/45560012456)

该版包含显式 `loop` 配置、verify/repair 状态、稳定快照、暂停恢复、Effect Receipt、有界重试、第五个验证修复黄金示例，以及编码智能体所需的受控进程、只读 Git、统一 Diff、七类 grader 和 TypeScript/Python 真实缺陷评测。[2.0.0 冻结提交](https://github.com/Eclipseic1848/CoreMind/commit/ea4f637dc3c6380e621ac401b29f650616af92ed) · [2.0.0 双平台与 DeepSeek 资格](https://github.com/Eclipseic1848/CoreMind/actions/runs/45540568139)

- 知识导入、检索引用、版本增量及撤回已合入主线。[知识模块](modules/manage-knowledge/README.zh-CN.md)
- 长期记忆与经验提炼采用 Hindsight。P2-B 实现、示例和验证记录已通过双平台工程 CI 并合入主线。[长期记忆模块](modules/manage-memory/README.zh-CN.md) · [合并记录](https://github.com/Eclipseic1848/CoreMind/pull/395)
- Skill 支持声明资源、固定提交安装和旧运行恢复。工具层提供本地、stdio MCP 与 Streamable HTTP MCP 互通验收，以及可选的 Playwright MCP 浏览器示例。[Skill 模块](modules/package-agent-skills/README.zh-CN.md) · [工具模块](modules/build-tools/README.zh-CN.md)
- 已验证从已合入源码构建的 npm/Python 安装件，以及从原文重建知识索引。冻结候选上的干净回装也已通过。[干净消费者说明](modules/manage-knowledge/CLEAN-CONSUMER.zh-CN.md)
- P3 已合入主线，交付可选本体模型、来源映射、SHACL 校验和业务动作绑定。四入口和三会话组合均通过双平台工程检查。[本体模块](modules/manage-ontology/README.zh-CN.md)
- P4-A 已合入主线。两个独立项目用合成资料接入真实检索、Hindsight、Qwen 和可选本体。四个公开入口和三个独立会话完成七个案例。[五域建设指南](guide/06-capability-construction.md) · [组合验收 #401](https://github.com/Eclipseic1848/CoreMind/issues/401)
- 版本冻结、候选验收和公开渠道回装的证据分别见 [#402](https://github.com/Eclipseic1848/CoreMind/issues/402)、[#403](https://github.com/Eclipseic1848/CoreMind/issues/403)、[#404](https://github.com/Eclipseic1848/CoreMind/issues/404)。[v2.0.0 里程碑](https://github.com/Eclipseic1848/CoreMind/milestone/3)

## `1.4.0`：持久任务与会话能力

- 原子保存任务阶段、checkpoint、typed document 与文本 entry，保留 revision、幂等、Schema 和单 writer 检查。
- 公共 `TaskSession` 提供启动、查询、恢复、取消与显式定义版本迁移；处理器从已提交阶段顶部继续，不保存 JavaScript 调用栈。
- 持久等待绑定绝对期限和 sleepId/wakeId；宿主负责 alarm、进程启动与 ready 任务的显式恢复，不新增后台分布式调度器。
- 稳定键调用在原 Run/ChildRun 下复用已提交结果，继续校验参数、顺序、能力、权限和副作用事实；未知外部效果仍须人工核对，不承诺外部 exactly-once。
- 会话树支持命名分支、持久选择与消息节点 fork；新会话不继承 Run 身份或授权，物理目录别名重开沿用经身份核验的旧存储。
- Protocol v2 协商任务/会话能力，TS 与同步/异步 Python 复用唯一 Node Worker；可信宿主注册任务定义，Python 不传源码、callable 或凭据。
- 汇总未发布 1.3 修复，补齐重试状态码边界、CI 失败传播及依赖修复/获准风险登记；风险接受不等于漏洞修复，详见[安全策略](../SECURITY.md)。

上述能力已合入源码，工程验收不等于生产效果或真实 Provider 认证。正式发布仍须取得最终提交、Runtime/Worker 和准确制品的严格资格，并验证公开渠道回装。完整变化见[1.4 发布说明](release/notes/v1.4.0.md)。

## 未独立发布的 `1.3.0`：并入 1.4 的审查修复

- 强化框架内部持久状态的工具写入保护，保留独立的宿主代码信任与执行权限边界。
- 并行分支首错取消同组并等待收尾，终态后不再准入迟到执行。
- Python 延迟参数注解生成正确 Schema，保留既有参数转换与显式 Schema 路径。
- Workflow 只将本步骤新增回答写入输出；历史仍作为模型上下文。
- Diff grader 比较状态与内容，并计入从 Git 状态列表消失的原有路径。
- Protocol v2 已接受运行的初始化或后台失败保留共享错误身份与脱敏审计。
- Web HTTP/读取错误等待正文取消尝试后结算活动，保留原业务错误。
- readline 的 `/exit`、`!exit` 请求取消并等待当前轮收尾，EOF 保持自然完成。
- doctor 按所选 Provider 校验凭据，不误报匿名/Header-only 端点，不加载脚本或发请求。
- 双语安全策略按最新正式 Release 描述支持状态，保留披露流程与安全边界。

这些修复纳入 1.4，不补发或要求安装 1.3；[1.3 准备说明](release/notes/v1.3.0.md)保留为历史记录，不能替代 1.4 的发布资格。

## `1.2.0` 已发布：可靠性、受控扩展与交互证据

已验收 Session 写入与恢复、最终工具参数、跨模型请求视图、暂态重试安全、模型输出上限、自定义认证、输出交付及消费者依赖身份修复；重复 Call 身份、关键日志前缀处理和 Python 通知消费也已合并验收。本发布线包含以下改进：

- 保留完整读写与同步的关键日志前缀处理优化，不承诺整体性能收益。
- Python 四桶通知原子 drain，默认保留、宿主响应与持久游标合同不变。
- 项目脚本 import 前显式加载信任，迁移须升级匹配 SDK/Worker，不替代执行授权。
- 字素光标、中段编辑、草稿恢复和有界普通输入历史，审批与粘贴隔离保留。

Windows MCP 启动使用固定 Job 资产与薄启动器，保留原 15 秒调用和 60 秒连接门禁。正式发布必须取得绑定最终提交与准确制品的严格 Provider、双平台工程/稳定性/覆盖率/真实 PTY，以及公开下载和回装证据。

### 纳入本发布线的未发布 1.1 开发能力

- 标准 `SKILL.md` 索引、按需加载和冻结快照恢复。
- 同 Run 持久 `/steer`、`/follow-up` 与五态控制回执。
- 经权限准入的本地 MCP stdio 工具与取消收尾。
- 固定 HTTP MCP 目标、精确资源授权与受控凭据。
- 宿主显式 OAuth 登录、取消、退出和登出。
- 显式 Config v3 `deferred` 中英文词法发现、声明 generation 与事实重建。
- 逐 Run/Call 终端执行证据、受控 Artifact 引用和安全输入。

Config v2、省略或显式 `direct` 的工具与 Protocol v1 保持兼容；`deferred` 必须显式选用 Config v3。新特性须使用支持相应能力的匹配 SDK 与 bundled Worker；使用 Protocol v2 时还须匹配 Schema 指纹；运行要求 Node.js ≥ 22.19，Python SDK 要求 Python ≥ 3.10。未知副作用仍须人工核对，不能盲目恢复；技能加载与工具发现都不授予新权限。真实外部授权服务器互通及全局成对性能收益尚未认证。

## `1.0.1`：运行时安全与集成加固

统一修复授权目标、网络预授权、Trace 凭据、预算与摘要认证、恢复准入、关闭竞争、Python 工具身份和终端取消；保留 Config v2、Protocol v1/v2 与同一 Node Runtime。详见[升级指南](migrations/0.8-to-1.0.zh-CN.md)和[变更日志](../CHANGELOG.md)。发布资格仍由本版本严格候选与公开制品证据决定。

## `0.8.0`：宿主验收与审查修复

Run 在成功前持久接收宿主的独立验收，拒绝后复用同 Run 的有界修正。默认工具路径、Restore 写租约、会话互斥、Run 轮数预算、Python 回调、脚本别名、TUI 结果身份、网页字节上限及 Windows 锁稳定性均已补充修复与回归。发布资格仍需当前候选的双平台、真实 Provider 与公开制品证据。MCP/LSP 与远程执行环境不属于本次交付。

## `0.7.1`：稳定性与发布证据加固

该版本不改变 Protocol wire contract。它扩展敏感 Header 别名检查，防止自定义 Provider 保存明文凭据；Artifact 导入拒绝符号链接、canonical path 越界和文件身份竞态；RunStore 正常追加只写新增 Fact；Protocol v2 长驻 Host 在终态回收幂等缓存并从权威 journal 恢复 duplicate/conflict 判断。Protocol v1 继续受支持，当前没有经批准的移除计划。

TUI 在 Run 忙碌时不再清空未发送的普通输入；发布失败会输出 P0 blockers、保留报告，并在公开产物已经创建时继续执行 Registry 回装验证。Python 包元数据与稳定版状态一致。该版本没有同版本真实 Provider 认证，旧版本网络例外和认证证据不能复用。

## `0.7.0`：Child Run 稳定版

该版本把根包、8 个 npm 包、Python SDK、bundled Worker、模块合同和发布元数据统一为 `0.7.0`。它汇总 `0.3.x-B/C` 与 Protocol v2，并增加唯一 Error Contract、Execution Security Gate，以及由 Config v2 门控、贯通 CLI/TUI/TypeScript/Python 的 Child Run 产品链路。

P0 实现、Node 22 双平台工程、候选 npm tarball、Python wheel、bundled Worker、TTY 与 Child Run 门禁已通过。严格 Provider 请求在 HTTP 响应前网络超时，维护者接受了精确绑定且仅限 `0.7.0` 的网络例外；它不是 live-provider 认证。Tag、GitHub Release、Registry 发布已完成；`0.3.2` 证据只作历史追溯。

## `0.3.x`：历史稳定性加固线

`0.3.x` 按 A → B → C 三批加固运行时语义，以兼容演进为主，不建设第二 Runtime，也不前移 Web、Jobs 或 Subagent。Config v2、Protocol v1、三档权限和现有成功路径保持兼容；为防止静默丢失、重复副作用或越权而新增的失败关闭状态必须显式、可迁移、可回滚，并通过维护者确认：

- **0.3.x-A：事实、身份与取消收敛**——声明唯一事实与派生投影（Session / Run / Workspace 三个事实域）、类型化身份与关联不变量、取消收敛与输入收据。设计与 Issues [#35～#42](https://github.com/Eclipseic1848/CoreMind/issues/35) 已完成，并随 `0.3.1` 公开发布。
- **0.3.x-B：工具与恢复**——统一 Tool Capability、显式工具阶段图与单调安全、分级 Durability Barrier、Workspace 单写者租约、持久化故障契约与正交错误结果；已随 `0.7.0` 交付。
- **0.3.x-C：证据系统**——事件回放与真实入口测试、跨模型长程 Context 生命周期、关键模块质量门、Provider 认证矩阵加固，以及“本地显性、外传明确”的可观测性基线；已随 `0.7.0` 交付。

版本号与日期不承诺；每批只有验收通过且维护者确认后才进入下一批。未经过真实测试的能力只标记为可配置，不标记为官方认证。

## 后续路线（版本范围待确认）

以下方向留待后续独立立项，版本和日期待定。

- Web开发环境：先运行与控制面，再在线编辑、测试与评测，复用现有Protocol与Runtime。
- 更多 MCP 服务互通、LSP、受控第三方插件、远程执行环境与平台生态：分别确认安全合同和兼容门禁后推进。
- 后续稳定版本：依据真实缺陷与社区反馈持续完善兼容、安全及可审计发布，不承诺未经确认的日期。

## `0.3.0`：二期内核与工程闭环

二期沿 `alpha → beta → rc` 建设框架内核，不改变 CoreMind 的三种使用方式：

- 统一关键依赖版本，通过私有 Adapter 隔离低层实现与公开合同。
- 建立可持久化、可中止、可暂停、可恢复且不重复副作用的 Harness 操作模型。
- 增强 Context 选择、压缩证据、长输出 Artifact 和可观测指标。
- 把 Coding/Engineering Kernel 建设为第一方核心内核，覆盖仓库理解、最小修改、Diff、验证、修复和回归。
- 保持 TUI、无头 CLI、TypeScript SDK 与 Python SDK 的终态、事件、审批和恢复一致。
- 为每批能力同步提供测试、SOP、Skill、中英文指南、示例、迁移与回滚说明。

`0.3.0-rc.2` 已完成 Batch 0～6：关键依赖保持同一精确版本族并由私有 Adapter 隔离；运行具备 durable operation、原子 RunState、Session 双后端合同、自动备份迁移和副作用不重放边界；长任务具备稳定上下文前缀、确定性压缩证据、真实缓存指标和工作区内受控 Artifact；编码能力是 Runtime 内第一方 Engineering Kernel；扩展面只开放四个受控生命周期事件，并提供可追踪轻量实验、七项 Provider 认证合同、TUI 运行证据视图和四入口共享 `RunSnapshot`。`0.3.0` 稳定版不新增产品行为，只同步稳定版本与发布材料；公开可用状态、候选 Provider 证据和最终发布资产始终以当前证据台账、Release 与 Registry 为准。

二期从不可变的 `0.2.0-rc.1` 参考基线开始，冻结公开类型、Config/Protocol Schema、关键依赖组合、P01～P20、双平台行为、同题编码评测条件和质量下限。覆盖率可以提高，不能下降；任何有意合同变化都必须说明迁移与回滚，不能为通过测试而降低门槛。

## 后续候选：Web 开发环境（范围待确认）

三期计划提供浏览器中的完整开发体验：

- 可视化配置智能体、工具和 Workflow。
- 在线代码编辑和项目文件管理。
- Trace 调试、测试和评测面板。
- 权限审批、运行状态和结果检查。
- 发布与部署指导。

Web 开发环境将复用 CoreMind Protocol 和现有 Runtime，不建设另一套执行引擎。

## 后续平台与生态

- 正式支持 macOS。
- 扩展社区模板、Skill、业务模块和黄金示例。
- 增加更多模型供应商的真实认证。
- 持续改善贡献者开发、测试、审查和发布体验。

新增能力仍需同步交付实现、测试、SOP、Skill、中英文指南和示例。

## 明确边界

CoreMind 不替用户决定业务目标、数据字段、审批责任或智能体架构，也不承诺自动完成所有业务开发。当前不计划提供官方托管 API、多租户 SaaS、官方 Docker 镜像或独立的纯 Python Runtime。

用户负责业务方向和最终验收；CoreMind 负责工程机制、保护边界、质量证据和开发指导。

## 参与路线图

欢迎通过 [GitHub Issues](https://github.com/Eclipseic1848/CoreMind/issues) 提交使用反馈、缺陷和能力建议。提交代码前请先阅读[贡献指南](../CONTRIBUTING.md)和[安全策略](../SECURITY.md)。
