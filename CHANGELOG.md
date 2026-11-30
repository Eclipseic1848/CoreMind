# CoreMind 变更日志

本文件记录面向用户的重要变化。历史版本记录保持不变。

[English](CHANGELOG.en.md)

## [2.4.0](https://github.com/Eclipseic1848/CoreMind/compare/v2.2.0...v2.4.0) (2026-11-30)


### Bug Fixes

* 修复任务与评测边界并刷新社区说明 ([ade4dfc](https://github.com/Eclipseic1848/CoreMind/commit/ade4dfc46973bdf5af7c24645312a0cfeeaef6a5)), closes [#503](https://github.com/Eclipseic1848/CoreMind/issues/503) [#504](https://github.com/Eclipseic1848/CoreMind/issues/504) [#505](https://github.com/Eclipseic1848/CoreMind/issues/505) [#506](https://github.com/Eclipseic1848/CoreMind/issues/506) [#507](https://github.com/Eclipseic1848/CoreMind/issues/507) [#508](https://github.com/Eclipseic1848/CoreMind/issues/508) [#509](https://github.com/Eclipseic1848/CoreMind/issues/509) [#510](https://github.com/Eclipseic1848/CoreMind/issues/510) [#511](https://github.com/Eclipseic1848/CoreMind/issues/511)

## 2.3.0

[2.2 到 2.3 迁移](docs/migrations/2.2-to-2.3.zh-CN.md) · [发布说明](docs/release/notes/v2.3.0.md) · [任务评测报告](examples/modules/evaluate-agents/TASK-AUDIT-20261128.zh-CN.md)

- 修复会话恢复中的工具历史、文件操作摘要和命令输出归档。拒绝不完整的压缩摘要，宿主审批异常时记录拒绝并阻止工具执行。
- 工作流支持多语言输出名的跨步骤引用，加载时检查嵌套步骤引用的 Agent。非法持久任务阶段结果返回 `task_checkpoint_invalid` 并保留原检查点。
- CLI 建项重试保留所选模型供应商，全屏聊天可通过 Ctrl+C 或输入结束退出。Python 同步及异步聊天采用项目默认 Agent，显式指定仍优先，取消异步启动时回收 Worker。
- 知识、Hindsight 记忆和本体分别更新至 0.1.2。知识目录隔离调用方对象并清理索引旧批次，记忆按库交错返回候选，本体单条记录校验聚焦候选主体。
- 更新订单与研究判分，拦截泛化评测整类漏跑和重复输入。公开评测默认使用 DeepSeek 官方渠道。原题保留原评分，新增独立的业务校准用例、知识短答语义判据和库存修复题。Loop 脱敏回执记录重复候选、预算耗尽和两路针对同一候选的裁决。
- 统一核对全部 npm 包的完整性后再上传，并将候选验收与冻结提交、Runtime 摘要对应。

## 2.2.0

[GitHub Release](https://github.com/Eclipseic1848/CoreMind/releases/tag/v2.2.0) · [2.1→2.2 迁移](docs/migrations/2.1-to-2.2.zh-CN.md) · [严格资格](https://github.com/Eclipseic1848/CoreMind/actions/runs/45939479096) · [公开回装](https://github.com/Eclipseic1848/CoreMind/actions/runs/45952019764)

- 修复工作流和 Loop 的条件比较与 switch 分支匹配，明确持久任务的 Schema 诊断。
- 新增可复现的泛化评测，分别记录工程夹具和 DeepSeek Flash 公网实测，并补充原业务示例的输出契约。
- 修复 Python Worker 关闭诊断、审批与工具注册恢复，以及 CLI 脚手架和评测输出。
- 完善知识查询及发布制品的统一预检。参阅[发布说明](docs/release/notes/v2.2.0.md)。

## 2.1.0

[GitHub Release](https://github.com/Eclipseic1848/CoreMind/releases/tag/v2.1.0) · [2.0→2.1 迁移](docs/migrations/2.0-to-2.1.zh-CN.md) · [正式构建](https://github.com/Eclipseic1848/CoreMind/actions/runs/45754986085) · [公开回装](https://github.com/Eclipseic1848/CoreMind/issues/427)

- 业务项目可用 `coremind create . --runtime-only` 生成最小配置，按需加载五项能力。
- 知识、Hindsight 记忆和本体提供三个独立的 0.1.0 组件。Skill 可从固定提交安装，工具可单独注册和撤除。
- CLI 列出可配置 Provider 并指向公开认证矩阵。实际认证按对应版本和制品核对。
- 更新 README、贡献指南、安全报告、五域说明、实施 SOP、开发 Skill 和最小示例。
- npm 包和 Python wheel 随包交付完整 MIT 许可和版权声明。

## 2.0.0

于 2026-11-25（UTC）发布。[冻结提交](https://github.com/Eclipseic1848/CoreMind/commit/ea4f637dc3c6380e621ac401b29f650616af92ed) · [发布构建](https://github.com/Eclipseic1848/CoreMind/actions/runs/45558309010) · [公开回装](https://github.com/Eclipseic1848/CoreMind/issues/404#issuecomment-7154981484) · [发布跟踪](https://github.com/Eclipseic1848/CoreMind/issues/404)

业务方现在可以从 `document-assistant` 模板创建资料整理项目，替换自己的资料、身份绑定、Skill 和本体模型。CLI/YAML、TypeScript、Python 同步和异步调用沿用同一个 Node Runtime。

- **知识。** Docling/RapidOCR 负责解析，BGE-M3 与 Qdrant 用于中文检索。结果给出文件、版本和位置。检索及解析 Markdown 表格引文时，数据行还带同一文件版本内的表头原文和行号，便于核对每个值对应的列。宿主可幂等导入、撤回版本、从原文重建索引。检索和旧引文解析均校验阅读范围。索引构建失败时保留上一份可用状态。[表格引文修复 #411](https://github.com/Eclipseic1848/CoreMind/issues/411)
- **长期记忆。** 宿主为 Hindsight 记忆库绑定读者和管理员。召回返回归属、版本和来源。写入、更正、遗忘及经验候选的确认由宿主管理，旧备份恢复后按遗忘回执清理。
- **Skill。** 根据业务任务说明生成可编辑草稿，使用标准 `SKILL.md`，按声明和权限读取资源。固定上游提交安装并以摘要冻结资源。旧 v1 快照沿用原恢复方式。脚本资源的读取与执行分别授权。资料助手按请求选择单份整理或两版比较，命中同一来源和位置后结束重复检索、说明范围并保存摘要。
- **工具。** 本地处理函数、stdio MCP 和 Streamable HTTP MCP 共用参数、取消和回执边界。可选 Playwright MCP 提供交互式浏览器。未知写入结果须凭原请求及回执核对。
- **可选本体。** 业务方提供 RDF 模型、映射、SHACL Core 约束与动作规则。RDFLib 和 pySHACL 返回约束位置、模型版本和动作前置条件。宿主另行授权执行并检查实际结果。
- **同轮多个工具。** 同一模型回合同时请求若干工具时，含独占或串行合同的批次按顺序执行；可并发的批次保留并发。审批、预算、持久化与工作区租约仍由 Runtime 执行。
- **Qwen 兼容端点。** 自定义 Provider 可显式使用 `qwen-chat-template` 将思考开关发送到 `chat_template_kwargs.enable_thinking`。旧 `qwen` 格式继续发送顶层开关。无效的显式格式会在配置阶段被拒绝，输出预算仍由 Agent 控制。
- **交付材料。** 五域建设指南给出能力图谱 04–08 的 20 项映射。资料助手模板提供双语说明、Skill 和四入口样例。P0 同步了依赖并清理已过期的审计例外。Windows 与 Linux 均通过稳定性、覆盖率及真实 PTY 检查。严格候选的资料助手在两个合成项目、两个独立主体上首次运行即通过 7/7。[双平台与 Provider 验收](https://github.com/Eclipseic1848/CoreMind/issues/403) · [七例记录](https://github.com/Eclipseic1848/CoreMind/issues/403#issuecomment-7153443452)

2026-11-24，资料助手在 Windows 开发环境以两个项目的小型合成资料、独立读者和两个 Hindsight 个人记忆库完成七个逻辑案例。CLI 比较两版资料，TypeScript 整理草稿并检查发布条件，Python 同步入口验证另一项目的资料与偏好，异步入口验证更正和撤回。另有三个独立 ChatSession 分别验证未设置偏好、已确认表格偏好及更正为清单。真实 Qwen3.8-27B 调用知识、记忆与可选本体服务。原始记录保留失败尝试与复验，同一案例只计一次。[运行方法与边界](https://github.com/Eclipseic1848/CoreMind/blob/d87a160a1f437b656043f1b977248dba09482cbc/examples/modules/manage-ontology/LIVE-COMPOSITION.zh-CN.md) · [逐次运行及摘要](https://github.com/Eclipseic1848/CoreMind/blob/d87a160a1f437b656043f1b977248dba09482cbc/examples/modules/manage-ontology/live-composition-results.json)

DeepSeek `deepseek-flash` 正式认证通过 12 项检查，零重试。单次授权为 30 分钟、人民币 10 元，SDK 估算上限 0.50 美元。SDK 记录 39,833 tokens、估算 0.012180252 美元；人民币已结算 0.088264 元，另有预留 6.316032 元。[认证作业](https://github.com/Eclipseic1848/CoreMind/actions/runs/45540568139/job/139014137383)

[1.4→2.0 迁移](docs/migrations/1.4-to-2.0.zh-CN.md) · [完整发布说明](docs/release/notes/v2.0.0.md)

## 1.4.0

本节记录 `1.4.0` 发布线；源码和发布准备不等于公开交付，实际状态以同版本 Release/Registry 与最终提交、准确制品的资格证据为准。1.4.0 包含未独立发布的 1.3.0 修复及本轮持久任务、会话树和跨语言能力；不补发 1.3.0。1.2.0 用户请按[迁移指南](docs/migrations/1.2-to-1.4.zh-CN.md)升级，最终固定正文见[发布说明](docs/release/notes/v1.4.0.md)。

### 安全与依赖

- **Linux 严格沙箱启动：** 由 Bubblewrap 直接启动受信 PID 1，避免 Ubuntu 26.04 上重复创建用户命名空间导致的启动拒绝；保留文件隔离、零能力、断网与原 seccomp 过滤器，并禁止嵌套用户命名空间。Bubblewrap 需支持 `--disable-userns` 和 `--as-pid-1`，缺少前置条件时拒绝执行。 ([#380](https://github.com/Eclipseic1848/CoreMind/issues/380))
- **框架状态保护：** 统一授权按 canonical 目标保护框架管理的持久状态，普通业务工具不能通过 `ask`、`assisted`、`full` 或显式 allow 改写这些状态。现存多硬链接文件的普通工具写入也会被拒绝；合法业务文件和宿主维护接口保留原职责。这是路径保护，不是任意宿主代码的 OS 沙箱。 ([#324](https://github.com/Eclipseic1848/CoreMind/issues/324))
- **开发构建依赖：** 将 Vitest 测试链的 Vite 固定为 `8.2.4`，仅将 VitePress `1.6.4` 子树的 Vite 覆盖为 `6.4.5`，修复编辑器启动相关漏洞；不引入预发行文档框架，也不新增风险豁免。变更限于开发/文档构建依赖，不改变 Runtime 权限或沙箱边界。 ([#350](https://github.com/Eclipseic1848/CoreMind/issues/350))
- **测试依赖安全修复：** 将 `vitest` 与 `@vitest/coverage-v8` 同步升级至 `4.1.12`，使测试链纳入 `@vitest/mocker` 的手工 mock 代码生成转义与 Windows redirect 路径规范化补丁（[GHSA-qxg6-89mg-rqv8](https://github.com/vitest-dev/vitest/security/advisories/GHSA-qxg6-89mg-rqv8)、[GHSA-xp26-3454-mjgp](https://github.com/vitest-dev/vitest/security/advisories/GHSA-xp26-3454-mjgp)）。变更仅限开发/测试依赖，不改变 Runtime 权限或沙箱边界，也不新增风险豁免。 ([#355](https://github.com/Eclipseic1848/CoreMind/issues/355))

- **生产与构建依赖加固。** fast-uri 更新至 3.1.9，固定 Linux 后端开发源的 Zod 更新至 4.6.6、node-forge 更新至 1.4.2，文档链的 Vite 更新至 6.4.5。 ([#359](https://github.com/Eclipseic1848/CoreMind/issues/359))
- **底层运行库 1.5.0 迁移。** 将八个依赖成员锁定到同一版本，纳入新增工具参数校验包，采用官方传递版本 Undici 8.12.3 与 minimatch 11.0.3，并同步 CoreMind 网络工具的 Undici 版本。两项传递依赖超出 #359 登记的九条公告影响范围，相应风险接受项移除。独立开发依赖风险仍按原范围审计，到期日为 2026-11-14。详见[安全说明](SECURITY.md)。 ([#379](https://github.com/Eclipseic1848/CoreMind/issues/379))

### 能力提升

- **任务原子提交：** 新增 internal `TaskCommitSession`，将 checkpoint、typed document 与文本 entry 作为同一持久事实提交；revision、内容绑定 commitId、Schema 身份和单 writer 约束支持安全重开与崩溃恢复。旧 Session/Run/Workspace 数据不迁移，原子性不涵盖外部业务副作用。 ([#362](https://github.com/Eclipseic1848/CoreMind/issues/362))
- **持久任务阶段与迁移：** 公共 `TaskSession` 支持 start/query/resume/cancel、阶段检查点与显式状态迁移；模型和工具复用既有 Runtime/Run/ChildRun、权限、预算与取消。重启从已提交阶段继续，无法确认的 Run 保留人工核对，终态任务不重做。 ([#363](https://github.com/Eclipseic1848/CoreMind/issues/363))
- **持久等待与幂等唤醒：** 原子保存下一阶段、检查点和绝对期限；重开后 nextWake 重新计算等待，持久 sleepId/wakeId 约束重复或过期通知。宿主负责进程启动、alarm 与显式恢复，不增加后台调度服务或扩大原超时。 ([#364](https://github.com/Eclipseic1848/CoreMind/issues/364))
- **稳定键调用与结果复用：** `runCalls`、`executeTool` 和调用查询将结果绑定父任务、阶段、版本及稳定键，并从原 Run/任务事实恢复。参数、能力或调用顺序分歧会拒绝并审计；未知外部效果仍由原恢复门拦截，所有键共享原权限、预算、取消和 ChildRun 上限。 ([#365](https://github.com/Eclipseic1848/CoreMind/issues/365))
- **公共会话树与分支：** `ChatSession` 提供树查询、命名分支、持久选择及按消息节点 fork；继续对话读取所选历史，原写锁与活动 Run 限制保留。fork 产生新会话和来源关联，不复制 Run/控制/授权身份。 ([#366](https://github.com/Eclipseic1848/CoreMind/issues/366))
- **跨语言任务与会话：** Protocol v2 增加独立能力与绑定身份的 DTO，TypeScript 与同步/异步 Python 经唯一 Node Worker 调用宿主注册的任务及会话导航。默认 Worker 不开放未注册任务，RPC 不传源码、模块路径或凭据；工具权限与项目代码信任分别校验，实际信任开关进入任务权限身份。原顶层错误分类与任务子码、v1 行为及所有超时保留。 ([#367](https://github.com/Eclipseic1848/CoreMind/issues/367))

### 缺陷修复

#### Runtime 与 Workflow

- **阿里云输出参数兼容：** 内置北京 `qwen-plus` 使用 `max_tokens`，命名 Agent 切换模型时重新选择上限字段，避免继承不兼容参数；其他自定义端点保留原行为。字段修复不代表真实认证已通过。 ([#381](https://github.com/Eclipseic1848/CoreMind/issues/381))
- **会话路径恢复：** 同一物理工作目录的 Windows 长短名或目录链接可重开并 fork 既有 v4 会话；核对目录与内部/公开文件身份后沿用原存储和 metadata.cwd，避免误入 v3 迁移，不搬移或改写历史。不同物理目录与复制文件仍拒绝。 ([#367](https://github.com/Eclipseic1848/CoreMind/issues/367))
- **重试状态码边界：** 请求 ID 或长数字中的 `503`、`524` 等子串不再把未知 Provider 错误误分类为瞬态；Loop 保留原错误及脱敏审计，暂停等待人工处理。独立状态码、其他瞬态原因、配额排除及原重试预算保持不变。 ([#360](https://github.com/Eclipseic1848/CoreMind/issues/360))

- **并行终止与准入：** 普通 `parallel` 子步骤首次失败或暂停时，取消同组其他步骤并等待收尾，保留首个错误；Run 结束后不再准入新模型调用。已开始操作保留收据，取消不等于回滚；全成功仍按声明顺序聚合。 ([#325](https://github.com/Eclipseic1848/CoreMind/issues/325))
- **步骤输出边界：** Workflow `prompt`/`call` 保留同一 Session 历史作为模型上下文，但步骤输出、`saveAs`、后续插值与 transcript 只包含本步骤新增的 assistant 文本，不重复历史回答。 ([#327](https://github.com/Eclipseic1848/CoreMind/issues/327))
- **v2 启动错误身份：** 已接受 Run 的 Runtime 初始化失败按共享错误分类持久化稳定错误码、对应终态与安全消息，供 `query`/`events` 查询，不再统一改为 `agent_failed`。未知异常以 `unclassified_error` 保守暂停并要求人工审计，不公开凭据或原始堆栈，也不表示可直接恢复。 ([#329](https://github.com/Eclipseic1848/CoreMind/issues/329))
- **租约持久化开销：** 对未改写的内置 `FileRunStore`，租约关键 Fact 后不再重复执行全局刷盘，降低慢磁盘下 MCP 关键路径的冗余同步开销；仍等待 critical acknowledgement 并拦截失败，释放前安全屏障保持。自定义 Store、子类以及改写 `commit` 或 `barrier` 的实例沿用原屏障行为。 ([#352](https://github.com/Eclipseic1848/CoreMind/issues/352))

#### Python 工具桥

- **延迟参数注解：** v1 `@client.tool` 自动 Schema 可解析 future/字符串形式的 `int`、`str`、`bool` 和既有支持的容器注解；无法解析的前向引用明确要求显式 `parameters`。保留 Node 侧先转换再校验的既有规则，转换后仍未通过 Schema 的参数在 callable 执行前拒绝；显式 Schema 兼容，复杂 typing 支持范围不扩大。 ([#326](https://github.com/Eclipseic1848/CoreMind/issues/326))

#### 评测

- **Diff grader：** `preserveExisting: false` 只关闭既有脏内容保护，`allowedPaths`、`forbiddenPaths`、`requiredPaths`、`maxChangedFiles` 仍按基线与终态的状态或内容差异执行。状态和内容均未变化的既有脏文件不计，原 untracked 文件删除计入变化；原 stage/unstage 计数及默认 `true` 保护不变。 ([#328](https://github.com/Eclipseic1848/CoreMind/issues/328))

#### Web 工具

- **响应正文收尾：** `web-fetch`/`web-search` 遇非 2xx 或正文读取失败时，等待正文取消/释放的清理尝试结束后才结算本地网络活动；清理异常保留原 HTTP/读取错误。成功、取消、权限与网络策略不变，`web-fetch` 原 2 MiB 正文上限保留。 ([#330](https://github.com/Eclipseic1848/CoreMind/issues/330))

#### CLI

- **readline 显式退出：** `/exit`、`!exit` 与 TUI 一致，先请求取消活动 Run 并等待收尾；普通管道 EOF 仍让已开始的回答自然完成。空闲退出、审批及 MCP 登录等待的既有行为保持，取消不回滚已开始工具副作用。 ([#331](https://github.com/Eclipseic1848/CoreMind/issues/331))
- **doctor 凭据策略：** 有配置时复用所选 Provider 的既有校验，合法匿名/Header-only 自定义端点不要求无关 API key；显式凭据缺失仍失败，内置鉴权要求不放宽。无配置通用诊断保留；检查不加载项目脚本、不发 Provider 请求，通过不代表凭据有效、真实连通或认证。 ([#332](https://github.com/Eclipseic1848/CoreMind/issues/332))

#### 工程验收

- **DeepSeek 人民币认证预算：** 固定 `deepseek-flash`、关闭思考并限制单次输出 1,024 token；全次认证按人民币高峰价格在外发前预留完整请求上界，父子调用、失败与取消共用账本，仅完整可信终态释放差额。新增明确批准的人民币上限，原美元估算门、零重试、超时和真实鉴权验收保留；不代表已完成真实认证。 ([#385](https://github.com/Eclipseic1848/CoreMind/issues/385))
- **阿里云认证费用边界：** 真实认证新增默认拒绝的确认项，仅在操作人核实北京 `qwen-plus` 有效免费额度且“用完即停”已生效后放行，并在证据中记录固定费用保护声明；不把零费率视为零费用，不代替账号核实，保留原预算、零重试、候选身份和全部超时。 ([#381](https://github.com/Eclipseic1848/CoreMind/issues/381))
- **CI 失败传播：** 拆分 Windows 工程门的多命令步骤，防止主 Python 等前序失败被后续成功覆盖；保留原命令、顺序、验收和超时，并补充真实 PowerShell 退出码反例。 ([#376](https://github.com/Eclipseic1848/CoreMind/issues/376))
- **Coding Kernel 解释器身份：** 优先使用 setup-python 提供的 pythonLocation 解析 Python 绝对路径，避免裸命令依赖 PATH 搜索；未设置时保留原行为，原 30 秒上限、退出码与错误分类保持。 ([#357](https://github.com/Eclipseic1848/CoreMind/pull/357))
- **取消竞态边界：** 验收夹具按真实取消准入边界及未完成 Call/Turn 身份核对关闭事件，修正场景标签导致的正常收尾误判，并检查真正迟到的已准入活动。增加确定进入审批再取消的回归、严格反例及双平台固定种子门；保留完整 1000 种子、原超时与全部不变量，生产取消与权限规则不变。 ([#348](https://github.com/Eclipseic1848/CoreMind/issues/348))

### 文档与发布工程

- **安全策略版本状态。** 双语 SECURITY 支持表链接最新正式 Release，记录已发布版本与既有加固、私密披露方式和安全边界，并区分早期底层依赖的风险接受与当前开发依赖审计范围。 ([#333](https://github.com/Eclipseic1848/CoreMind/issues/333), [#359](https://github.com/Eclipseic1848/CoreMind/issues/359), [#379](https://github.com/Eclipseic1848/CoreMind/issues/379))
- **统一 1.4.0 交付材料：** 纳入原 1.3.0 发布准备、安装导航与 Worker 生成物同步，统一根与 8 个 npm 包、Python、内部精确依赖、锁文件、模块与 TTY 模板到 1.4.0。同步双语 README、设计/指南/SOP/Skill、示例、1.2→1.4 迁移、路线图和文档站，固定发布正文包含完整本版本变更。1.3.0 不独立发布，历史文档与证据保留。 ([#334](https://github.com/Eclipseic1848/CoreMind/issues/334), [#346](https://github.com/Eclipseic1848/CoreMind/issues/346), [#358](https://github.com/Eclipseic1848/CoreMind/pull/358), [#368](https://github.com/Eclipseic1848/CoreMind/issues/368))
- **能力操作材料：** 任务提交、阶段、等待、稳定键调用、会话树和跨语言入口均配套双语指南、模块合同、SOP/Skill、离线可运行示例及真实进程恢复回归；工程检查不代替最终 Provider 或正式发布资格。 ([#362](https://github.com/Eclipseic1848/CoreMind/issues/362), [#363](https://github.com/Eclipseic1848/CoreMind/issues/363), [#364](https://github.com/Eclipseic1848/CoreMind/issues/364), [#365](https://github.com/Eclipseic1848/CoreMind/issues/365), [#366](https://github.com/Eclipseic1848/CoreMind/issues/366), [#367](https://github.com/Eclipseic1848/CoreMind/issues/367))

### 兼容与发布边界

保留 Config v2/v3、Protocol v1/v2 和唯一 Node Runtime。新任务/会话 DTO 与 capability 需要同步升级 SDK 和 bundled Worker，并通过新 v2 Schema 指纹检查。默认 Worker 不接收任意可执行任务；宿主代码信任不等于沙箱或工具授权。`ToolPolicy` 的可选 `protectedPaths` 和授权身份的可选 `signal?: AbortSignal` 保持既有调用兼容。

旧 Session/Run/Workspace 不统一迁移；新的任务事实和会话选择记录由新 SDK 管理，旧 SDK 不接管。回滚前必须停止所有 writer，恢复升级前的程序、SDK、Worker 与完整状态备份；未知外部效果不能无条件重放，也不承诺外部 exactly-once、自动副作用回滚或分布式锁/调度。详见[1.2→1.4 迁移](docs/migrations/1.2-to-1.4.zh-CN.md)。

正式发布仍须绑定最终 main、当前版本、Runtime/Worker 和准确制品的严格 Provider、双平台工程/稳定性/覆盖率/真实 PTY，以及公开下载与回装证据。旧认证、历史例外、单项工程 CI 和文档同步均不能代替本轮资格；实际状态以同版本 Release/Registry 及最终资格证据为准。

## 1.3.0

本节记录 `1.3.0` 发布准备范围，包含 #324–#333 已验收合入的十项修复；不表示已经公开发布。详见[固定双语发布说明](docs/release/notes/v1.3.0.md)与[1.2→1.3 迁移指南](docs/migrations/1.2-to-1.3.zh-CN.md)。

### 安全修复

- **框架状态保护：** 统一授权按 canonical 目标保护框架管理的持久状态，普通业务工具不能通过 `ask`、`assisted`、`full` 或显式 allow 改写这些状态。现存多硬链接文件的普通工具写入也会被拒绝；合法业务文件和宿主维护接口保留原职责。这是路径保护，不是任意宿主代码的 OS 沙箱。 ([#324](https://github.com/Eclipseic1848/CoreMind/issues/324))
- **开发构建依赖：** 将 Vitest 测试链的 Vite 固定为 `8.2.4`，仅将 VitePress `1.6.4` 子树的 Vite 覆盖为 `6.4.4`，修复编辑器启动相关漏洞；不引入预发行文档框架，也不新增风险豁免。变更限于开发/文档构建依赖，不改变 Runtime 权限或沙箱边界。 ([#350](https://github.com/Eclipseic1848/CoreMind/issues/350))
- **测试依赖安全修复：** 将 `vitest` 与 `@vitest/coverage-v8` 同步升级至 `4.1.12`，使测试链纳入 `@vitest/mocker` 的手工 mock 代码生成转义与 Windows redirect 路径规范化补丁（[GHSA-qxg6-89mg-rqv8](https://github.com/vitest-dev/vitest/security/advisories/GHSA-qxg6-89mg-rqv8)、[GHSA-xp26-3454-mjgp](https://github.com/vitest-dev/vitest/security/advisories/GHSA-xp26-3454-mjgp)）。变更仅限开发/测试依赖，不改变 Runtime 权限或沙箱边界，也不新增风险豁免。 ([#355](https://github.com/Eclipseic1848/CoreMind/issues/355))

### 缺陷修复

#### Runtime 与 Workflow

- **重试状态码边界：** 请求 ID 或长数字中的 `503`、`524` 等子串不再把未知 Provider 错误误分类为瞬态；Loop 保留原错误及脱敏审计，暂停等待人工处理。独立状态码、其他瞬态原因、配额排除及原重试预算保持不变。 ([#360](https://github.com/Eclipseic1848/CoreMind/issues/360))

- **并行终止与准入：** 普通 `parallel` 子步骤首次失败或暂停时，取消同组其他步骤并等待收尾，保留首个错误；Run 结束后不再准入新模型调用。已开始操作保留收据，取消不等于回滚；全成功仍按声明顺序聚合。 ([#325](https://github.com/Eclipseic1848/CoreMind/issues/325))
- **步骤输出边界：** Workflow `prompt`/`call` 保留同一 Session 历史作为模型上下文，但步骤输出、`saveAs`、后续插值与 transcript 只包含本步骤新增的 assistant 文本，不重复历史回答。 ([#327](https://github.com/Eclipseic1848/CoreMind/issues/327))
- **v2 启动错误身份：** 已接受 Run 的 Runtime 初始化失败按共享错误分类持久化稳定错误码、对应终态与安全消息，供 `query`/`events` 查询，不再统一改为 `agent_failed`。未知异常以 `unclassified_error` 保守暂停并要求人工审计，不公开凭据或原始堆栈，也不表示可直接恢复。 ([#329](https://github.com/Eclipseic1848/CoreMind/issues/329))
- **租约持久化开销：** 对未改写的内置 `FileRunStore`，租约关键 Fact 后不再重复执行全局刷盘，降低慢磁盘下 MCP 关键路径的冗余同步开销；仍等待 critical acknowledgement 并拦截失败，释放前安全屏障保持。自定义 Store、子类以及改写 `commit` 或 `barrier` 的实例沿用原屏障行为。 ([#352](https://github.com/Eclipseic1848/CoreMind/issues/352))

#### Python 工具桥

- **延迟参数注解：** v1 `@client.tool` 自动 Schema 可解析 future/字符串形式的 `int`、`str`、`bool` 和既有支持的容器注解；无法解析的前向引用明确要求显式 `parameters`。保留 Node 侧先转换再校验的既有规则，转换后仍未通过 Schema 的参数在 callable 执行前拒绝；显式 Schema 兼容，复杂 typing 支持范围不扩大。 ([#326](https://github.com/Eclipseic1848/CoreMind/issues/326))

#### 评测

- **Diff grader：** `preserveExisting: false` 只关闭既有脏内容保护，`allowedPaths`、`forbiddenPaths`、`requiredPaths`、`maxChangedFiles` 仍按基线与终态的状态或内容差异执行。状态和内容均未变化的既有脏文件不计，原 untracked 文件删除计入变化；原 stage/unstage 计数及默认 `true` 保护不变。 ([#328](https://github.com/Eclipseic1848/CoreMind/issues/328))

#### Web 工具

- **响应正文收尾：** `web-fetch`/`web-search` 遇非 2xx 或正文读取失败时，等待正文取消/释放的清理尝试结束后才结算本地网络活动；清理异常保留原 HTTP/读取错误。成功、取消、权限与网络策略不变，`web-fetch` 原 2 MiB 正文上限保留。 ([#330](https://github.com/Eclipseic1848/CoreMind/issues/330))

#### CLI

- **readline 显式退出：** `/exit`、`!exit` 与 TUI 一致，先请求取消活动 Run 并等待收尾；普通管道 EOF 仍让已开始的回答自然完成。空闲退出、审批及 MCP 登录等待的既有行为保持，取消不回滚已开始工具副作用。 ([#331](https://github.com/Eclipseic1848/CoreMind/issues/331))
- **doctor 凭据策略：** 有配置时复用所选 Provider 的既有校验，合法匿名/Header-only 自定义端点不要求无关 API key；显式凭据缺失仍失败，内置鉴权要求不放宽。无配置通用诊断保留；检查不加载项目脚本、不发 Provider 请求，通过不代表凭据有效、真实连通或认证。 ([#332](https://github.com/Eclipseic1848/CoreMind/issues/332))

#### 工程验收

- **取消竞态边界：** 验收夹具按真实取消准入边界及未完成 Call/Turn 身份核对关闭事件，修正场景标签导致的正常收尾误判，并检查真正迟到的已准入活动。增加确定进入审批再取消的回归、严格反例及双平台固定种子门；保留完整 1000 种子、原超时与全部不变量，生产取消与权限规则不变。 ([#348](https://github.com/Eclipseic1848/CoreMind/issues/348))

### 文档

- **安全策略版本状态：** 双语 SECURITY 支持表链接最新正式 Release，准确标明 1.2.0 已发布与既有安全加固已交付；保留 `0.3.1` 重大安全问题例外、私密披露方式及原安全边界，不把本轮新保护归为旧版能力。 ([#333](https://github.com/Eclipseic1848/CoreMind/issues/333))

- **发布材料与验证：** 同步 1.3.0 包版本、模块与 TTY 模板，冻结随包 Worker，补充双语迁移和发布材料，并把新版本固定正文纳入既有回归；正式发布仍须完成最终提交的严格资格与公开回装。 ([#334](https://github.com/Eclipseic1848/CoreMind/issues/334))
- **安装与导航一致性：** 同步双语快速入门、CLI/配置指南、npm/Python 包说明及文档导航的 1.3.0 安装目标、当前资格和 1.2→1.3 迁移入口，保留历史指南与原安全、信任和认证边界。 ([#346](https://github.com/Eclipseic1848/CoreMind/issues/346))

### 兼容与发布边界

Config/Protocol 版本不升级，保留 Config v2/v3、Protocol v1/v2 和统一 Node Runtime。`ToolPolicy` 构造选项新增可选 `protectedPaths` 保护条目，`authorize()` 的 `identity` 新增可选 `signal?: AbortSignal`，既有调用保持兼容；SDK 与 bundled Worker 须同步升级并保留原指纹检查。正式发布仍需绑定最终 main 提交、当前版本、Runtime/Worker 与准确制品的严格 Provider、双平台工程/稳定性/覆盖率/真实 PTY，以及公开下载和回装证据。旧版本认证、历史例外与单项 CI 不能替代本轮资格；外部副作用仍需人工核对。

## 1.2.0

未独立发布的 1.1 开发成果并入 1.2，公开用户从 1.0.1 直接升级。详见[双语发布说明](docs/release/notes/v1.2.0.md)和[迁移指南](docs/migrations/1.0-to-1.2.zh-CN.md)。

### 实现与修复

- 纳入标准 Skill、持久控制、受控 MCP/显式认证、Config v3 发现、终端证据和文档渲染修复。
- 修复 Session 多持有者写入、失效历史与 JSONL 尾段恢复；本机硬链接租约不提供分布式锁。
- 严格校验最终工具参数结构；按模型身份处理历史思考，保留原 Session、普通回答和工具配对。
- 明确暂态错误的有界重试；步骤有写入、外部效果或委派后暂停核对，纯读保留重试。
- 模型输出上限以 `failed` / `model_output_limit` 保留部分正文，不执行附带工具或继续编排。
- 自定义兼容端点支持免 key/Header-only；显式凭据缺失不降级匿名。CLI/Worker 有界输出队列和关键交付失败收尾保留审批及取消输入。
- 校验七成员真实消费者依赖图及 Worker/wheel 构建身份；保留关键事实同步和原子 owner 发布。

- 重复 Agent/Step/Call 身份在运行和同 Run 恢复中拒绝再次准入；保留首条事实、原绑定和合法新身份。已合并并通过双平台 CI。

- 黄金示例文档生成器保留验证修复示例的手工定制材料，不再用通用模板覆盖；五示例索引和其余示例的原生成路径保留。
- 修复正常拒绝项目脚本后的 SDK 关闭：仅对入口检查完成且尚未创建 Runtime 的明确拒绝保留原静止状态；读取或工厂失败，以及此前未静止的执行状态，仍按原保守规则处理。

### 迁移边界与发布要求

关键日志前缀处理与 Python 四桶通知 drain 已合并验收。缓存只减少命中的解析/序列化，不减少完整读写；drain 不提供服务端确认或持久游标推进。支持项目脚本 import 前显式信任和终端字素编辑/有界历史；加载信任不替代执行权限或 OS 沙箱。Config v2、Protocol v1/v2 继续支持；新 SDK/Worker 一起更新，v2 指纹按最终 Schema 核定。升级前停进程并备份；回滚统一恢复 1.0.1 与升级前状态，人工核对外部效果。

Windows MCP 启动使用固定 Job 资产与薄启动器，保留原 15 秒调用和 60 秒连接门禁。正式发布必须取得绑定最终提交与准确制品的严格 Provider、双平台工程/稳定性/覆盖率/真实 PTY，以及公开下载和回装证据。局部验证不等于外部互通或整体性能结论。

## 1.1.0 — 未发布历史草稿，纳入 1.2.0 目标

### 新增与改进

- 标准 `SKILL.md` 支持索引与按需 `load_skill`；所选正文在 Runtime 创建时冻结，恢复沿用原快照，加载技能不增加权限。
- 持久 `/steer` 与 `/follow-up` 在同一 Run 内追加输入；`accepted/applied/rejected/duplicate/conflict` 控制回执与输入认领、完成分开记录。
- 本地 MCP stdio 工具经显式配置、权限与预算准入后启动，结束或取消时收尾；受信宿主进程不等于沙箱。
- 受控 HTTP MCP 绑定固定目标、精确资源 URI 与环境变量或 `SecretRef` 凭据；不沿资源内容读取任意宿主路径，Child Run 不继承 MCP 授权。
- 宿主显式 OAuth 登录使用 PKCE、state 与受控 loopback 回调，支持取消、退出与登出；不自动打开浏览器或把业务 401/403 当作登录许可。
- Config v3 显式 `deferred` 工具支持中英文词法发现；声明按 execution 隔离，命中持久安装后从后续请求生效，generation 与选择事实可重建，发现不增加执行权限。
- 终端按真实 Run/Agent/Step/Call 展示审批、结果、耗时与 Effect，区分 stored/blocked Artifact；中文合并输入、字符簇退格、粘贴留稿和退出收尾均保持明确语义。
- 文档站恢复导航与主题标题的正常渲染，同时保留配置与发布说明占位符的字面显示。
- FileRunStore 移除临时锁文件的冗余磁盘同步；完整 owner 的原子发布、关键事实同步与取消静止条件保持原有保证。
- Windows 本地 MCP 在启动前建立专属 Job 进程树所有权；关闭须确认全部后代退出，失败时不报告静止。系统策略禁止辅助程序或 Job 时在服务执行前拒绝。

### 升级、兼容与发布资格

Config v2、省略或显式 `direct` 的工具与 Protocol v1 保持兼容；`deferred` 必须显式选用 Config v3。新特性须使用支持相应能力的匹配 SDK 与 bundled Worker；使用 Protocol v2 时还须匹配 Schema 指纹；运行要求 Node.js ≥ 22.19，Python SDK 要求 Python ≥ 3.10。未知副作用仍须人工核对，不能盲目恢复；技能加载与工具发现都不授予新权限。真实外部授权服务器互通及全局成对性能收益尚未认证。

本节保留未独立发布的 1.1 开发记录，能力并入 1.2 目标，不表示存在 1.1 正式版本。1.2 可用性与资格以最终版本、提交和准确制品证据为准；1.0.1 及更早已发布记录与许可声明不变。

## 1.0.1 — 2026-09-25

### 修复

- 修复 Protocol v2 注册工具时丢弃 `parameters` JSON Schema 的 `properties`、`required` 等字段，导致 Python SDK 注册的工具无法被模型正确调用的问题（[#234](https://github.com/Eclipseic1848/CoreMind/issues/234)）。同步重建 Python SDK 内置 Worker，并增加协议与真实 SDK→Worker→模型请求回归。

## 1.0.0 — 2026-09-24

### 修复与加固

- 文件审批、Checkpoint 与实际执行共用冻结目标；Git 默认禁用外部辅助执行并限制读取范围。保留全部并行 Driver，取消与事实身份覆盖每个实例。
- Run 接受与独立恢复操作持久化；非法恢复在准入前拒绝，关闭竞争写入可查询终态或保留原暂停。查询水位与投影快照一致，事件分页减少不必要的整份投影复制。
- 网络允许不再隐式批准写入或外部副作用；Windows Shell 必须同时明确选择 full、workspaceOnly=false 和 network=allow。Linux Web 使用显式宿主网络域，保留 Child 权限校验与取消收尾，不借用 Shell 沙箱的隔离声明。
- Trace 清除结构化及跨分块文本中的可识别凭据，保留数值与授权合同字段。含凭据的步骤候选在持久化及宿主验收前明确失败；普通候选正文与哈希保持不变。
- 摘要复用解析后的 Provider 凭据，并受原 Run 预算、deadline 和取消约束。耗尽 token 或费用后不得发起下一次模型请求；摘要超预算不再报告成功。
- v1 Python 工具按 Run/Call 隔离，取消释放本地等待，迟到结果不串运行；外部函数未返回时不声称 quiescent。v1 chat 保留调用方 run_id；用户事件回调按序隔离，避免协议读取重入死锁。
- CLI --print 保持纯正文；readline 在飞处理 /abort 并清空旧审批，/exit 保留等待本轮结束语义。TUI 限制历史保留并保持未结工具身份。

### 升级与能力边界

- Config v2、Protocol v1/v2 和统一 Node Runtime 保持；Python SDK 仍依赖 Node.js >=22.19，Git 工具最低要求 Git 2.36。v1 新增协商能力 scopedToolResults 及可选 tool_result.runId，旧 Worker 不会收到未协商字段。
- SDK 与 bundled Worker 必须匹配 Schema 指纹。新版本可读旧日志；旧程序不能继续写入含 admission 的新日志。升级前备份持久状态，回滚使用匹配的程序与备份。
- 无空白流式片段可能延迟到轮次结束，未闭合安全缓冲上限 65,536 字符，超限或步骤包含可识别凭据时返回 redaction_failed。
- 不新增托管 API、多租户服务、纯 Python Runtime、MCP/LSP、durable detach 或 macOS 正式支持。40 个可配置 Provider 不代表均已认证；正式发布必须取得本版本、最终提交及 Runtime 摘要绑定的 strict-provider、双平台 Candidate/PTY 和公开制品回装证据，旧版本例外不适用。

## 0.8.0 — 2026-09-08

### 新增

- 宿主可在 Run 成功前独立验收候选。验收请求与决定持久化；reject 后由同一个 Run 的有界 Loop 修正，accept 应用后才允许成功。支持 Protocol v2 和 Python SDK；未知结果暂停，取消与冷恢复保持失败关闭。

### 修复

- Child Run 未显式配置单次输出上限时沿用所选模型的上限，并受子任务 token 预算约束，避免把累计预算误当作模型输出能力。
- Child Run 的读取工具省略路径时，按实际工作区根目标检查权限，避免默认路径超出允许范围。
- Checkpoint Restore 使用工作区独占写租约，拒绝与其他运行争用文件，并保留人工修改冲突检查。
- 同一 ChatSession/Runtime 拒绝重叠执行，取消收尾完成后才能开始下一轮。
- Run 的 maxTurns 在模型请求前共享计数，覆盖顺序工作流、质量重试和并行步骤；HTTP transport retry 仍受既有 maxRetries 约束。
- Python 普通事件回调异常不再中断协议读取；诊断仅保留异常类型。
- 自定义脚本工具使用配置名称，多个别名不会修改同一个导入缓存对象。
- TUI 使用不可变消息状态，工具结果按 callId 对齐，同名乱序结果和未知身份不会污染其他调用。
- web-fetch 按实际响应字节限制为2 MiB，超限取消读取，保留跨块 UTF-8 解码与取消收尾。
- Windows 会话打开锁容忍短暂 EPERM/EACCES，仍须成功独占创建；持续权限错误有界返回。
- 文档发布回退明确指定仓库；宿主验收与 Windows CLI 测试调整等待预算，不改变生产超时。

### 能力与资格边界

本版本不包含 MCP/LSP、新远程执行环境、durable detach 或消费者项目改动。40个可配置 Provider 不等于40个已认证 Provider。0.7.0/0.7.1 的历史发布豁免不适用于0.8.0；正式发布需绑定当前版本、提交与 Runtime 摘要的严格认证，以及双平台 Candidate/PTY 和公开制品回装。

## 0.7.1 — 2026-09-03

- 发布与文档工作流统一使用固定的 npm `11.5.1`，并把 P0 网络例外分别绑定候选 Runtime 与最终 Runtime 摘要，避免文档部署或发布回装因工具链漂移、摘要混用而给出错误结论。
- Execution Security Gate 扩展敏感 Header 别名识别；`api-key`、`x-auth-token`、`x-access-token`、`x-goog-api-key`、`x-amz-security-token` 等凭据 Header 与既有认证头一样，禁止字面量并要求使用环境变量引用或宿主 `SecretRef`。
- Artifact 导入在读取前校验符号链接、canonical path 与文件身份，并在删除临时源文件前再次核对身份；合法普通临时文件仍按原行为脱敏、摘要、存储和清理。
- `FileRunStore` 正常追加只写入新增 JSONL Fact，不再为每条记录重写完整历史；不完整尾行修复、sequence 冲突、Writer 锁和关键同步语义保持不变。
- Protocol v2 的 start 与 tool-result 幂等状态在终态后回收，并可从权威 Runtime journal 重建 duplicate/conflict 判断；wire contract 不变，Protocol v1 继续受支持，当前没有经批准的移除计划。
- TUI 在 Run 忙碌时保留未发送的普通输入，同时继续允许 `/abort` 与 `/children`；空闲提交行为不变。
- 发布失败时会输出具体 P0 blockers、始终上传失败报告，并在公开制品已创建时继续执行 npm/PyPI 回装验证；最终工作流仍如实保持失败状态。Python 包元数据现标记为 `Production/Stable`。
- `v0.7.1` 发布线统一 GitHub Release、8 个 npm 包与 PyPI；公开可用性以各渠道实时页面为准。仓库台账未收录同版本静态 Provider 记录，但正式发布必须使用绑定候选提交与 Runtime 摘要的 strict-provider 工作流 Artifact，且不能复用 `0.7.0` 的一次性网络例外。

## 0.7.0 — 2026-09-02

- Provider 认证现绑定受保护 main 的同次候选 Runtime 包与实际 SHA-256，并在人工批准的 Provider、模型、凭据来源、费用和时限内，以零自动重试完成父模型、Delegation Tool、Child Run、受控子级 Tool、结构化结果与取消收敛检查；失败、超限、未知 Effect 或证据不完整时不写入成功台账。
- 严格候选运行 `33582995518` 的 Ubuntu/Windows 候选矩阵成功；`alibaba-model-studio/qwen-plus` 的首个真实请求在获得 HTTP 响应前以 `provider_transient / Request timed out` 失败，未自动重试、未生成 Provider 成功证据。维护者在 Issue #113 接受仅限 `0.7.0`、精确绑定运行、失败 Job 与 Runtime 摘要的网络例外；该裁决不是 live-provider 认证，后续版本不得复用。
- 新增后端无关的 `SecretRef` 与宿主注入 `SecretResolver`，仅在 Provider Adapter 边界解析 API key 和 Header 引用。明文凭据使用 `execution_security_violation`，缺失环境变量、resolver 或空解析结果使用 `secret_reference_unresolved`；check、Runtime、Worker、Python bundled Worker 与 Child Run 均在 Provider、Tool 或 Fact 副作用前失败关闭，不回退到其他凭据来源，也不在错误或持久化数据中暴露引用和值。
- 新增由 Protocol 包拥有的类型化 Error Contract 唯一注册表，覆盖现有稳定自有错误码并统一终态、取消、重试和人工处置分类。Config、Runtime、Provider、Tool、Child Run、Evaluation、Protocol、Worker、CLI、TUI 与双 SDK 已迁移到该合同；Protocol v1/v2 schema、fingerprint 与公开 Outcome 类型从注册表派生，Python 包携带构建生成且逐项校验的只读分类。自定义工具通过 `ToolExecutionError` 显式声明可预期的 `tool_execution_failed`，裸 Adapter 异常与其他未知外部码仅以脱敏审计信息进入 Outcome 与持久 Fact，公开码收敛为暂停且禁止自动重试的 `unclassified_error`；未登记自有码由 TypeScript 类型门和 Python CI 门拒绝。
- Subagent 统一建模为完整 Child Run，新增稳定父子身份、幂等委派、单调 authority、父预算划拨、结构化取消/join、orphan audit 与递归树投影。
- Config 现为每个父 Agent 声明独立的六维 Delegation Budget 池，并以深度 3、活动子级 4、总后代 32 作为只可收紧的默认层级上限。可证明发生在首个委派 Fact 前的初始化失败会释放预留；一旦创建成功或关键创建 Fact 的提交结果未知，身份与预算都会保留，未使用额度不退款。相同 DelegationId 与相同输入只返回原 ChildRunId，不同输入以冲突失败且不重复执行。
- 真实 Child Runtime Adapter 在执行前验证同一 authority、RunId、AbortSignal、任务、实际模型、canonical Workspace、权限、工具、环境探针和有限预算。
- Protocol v2、Worker、TypeScript `RunResult`、CLI JSONL、TUI `/children` 与 Python bundled worker 共享同一 Fact Projection；1,000 个确定性交错种子覆盖兄弟并发、重复委派、取消、失败与 join。
- 无头 CLI 现以人类摘要和稳定 `child_run` JSONL 事件展示 Child Run 的父子身份、目标、状态、Outcome 与 Recovery；Python SDK 通过 bundled Worker 的 v1 结构化结果及 v2 events/query 观察同一持久化父子树，不新增独立 spawn、list、resume 或 detach 入口。
- TUI 默认摘要突出 Child Run 数量、活动后代与未处置风险；`/children` 通过只读 `ChatSession.inspectCurrentRunProjection()` 从已持久化 canonical Facts 展开当前或终态父子树、目标、预算、Outcome、Recovery 和风险正文。`delegate` 审批卡优先显示目标、任务摘要、显式引用和收紧预算，并明确该批准只允许创建 Child Run，不预先批准子级 Effect；当前 Runtime 未提供的独立子级处置控制不会伪造显示。
- 委派批准矩阵现由所有 Runtime 入口统一执行：`ask` 每次批准，`assisted` 只自动批准 Config 显式 `preapproved: true` 且满足全部限制的目标，`full` 也不能覆盖 deny、allowlist、预算、工具不扩权、路径、网络或凭据硬边界。CLI/readline 与 TUI 都明确显示固定目标、任务摘要、六维预算和限制；批准事实携带参数指纹及与实际创建 Fact 相同的 Child Run 输入指纹。Child Run 的 ToolPolicy 与 Effect 审批仍独立并写入各自 Run 事实。
- 跨进程验收覆盖正式 Delegation Tool 按 Child wall time 有界取消并最终 join、Host 崩溃后先完成 orphan audit 再从同一事实前缀恢复 Protocol v2 tree、Child Worker 崩溃、父取消后无遗留子进程、Provider/Effect 不重放，以及父子 Workspace 竞争只有一个 Writer；已合入的 P0 实现和严格候选的 Node 22 双平台工程、候选包及真实 TTY 门禁通过。当前不支持 durable detach。
- 根版本、8 个 npm 包、内部精确依赖、Python SDK、bundled Worker、模块合同、文档和 Release Please 元数据统一为稳定版 `0.7.0`。源码开发与 CI 固定 npm `11.5.1`，避免已退役的旧审计接口误拒绝有效 workspace 树。`v0.7.0` Tag、[GitHub Release](https://github.com/Eclipseic1848/CoreMind/releases/tag/v0.7.0)、8 个 npm 包与 [PyPI](https://pypi.org/project/coremind-ai/0.7.0/) 已从同一版本同步发布。
- Phase Gate 已同步双语 README 与安全策略；行为准则、贡献指南和 MIT License 的事实、流程与联系人未变化，因此保持不变。

## 0.3.2 — 2026-08-26（已合并候选，尚未发布）

### Replay 与显性可观测性

- 新增 deterministic `ReplayKit`，从固定 Run Facts 与 Provider request fixture 重建 RunSnapshot、Context、Artifact、RecoveryDecision 和本地观测；0.3.0/0.3.1 缺少 Telemetry 字段的历史 Fact 显式标记为 `legacy_default`。
- `RunResult.observability`、CLI JSONL、TUI `/observability`、Worker 与 Python SDK 共享同一 Fact Projection，显示 Run/Turn/Call、耗时、错误、Context、Artifact、共享状态、Telemetry 模式、脱敏 origin、授权范围和交付队列。
- Telemetry 默认 `DISABLED`，不构造 Exporter、不读取凭据。`FEEDBACK_ONLY` 只接受绑定同一 Run 与 canonical Fact 前缀指纹的持久 consent；`content` 需要声明保留目的和撤销方式的独立授权。模式、目标、字段或范围指纹不一致均失败关闭。
- Exporter DNS/TLS/401/429/timeout、queue full、重复、drop、脱敏失败和 shutdown 超时只更新可丢弃的交付投影，不改变 RunOutcome、Facts 或恢复结论；`handed_off` 明确不等于接收端 delivered。
- 当前源码只交付可注入 Exporter seam、受信任 Adapter 收据合同与离线故障证据；Core 校验精确 origin、解析地址、redirect/proxy deny、TLS strict 和收据指纹，但该收据不证明网络策略真实执行。没有新增 OTel 依赖，也没有执行真实 OTLP endpoint、凭据或 Telemetry 出网；`0.3.2` Provider 七项认证是独立证据，不能替代 Telemetry 出站验证。

### Context 生命周期与长任务

- 按实际 Provider/model 和本次请求解析 Context 窗口、输出上限与证据来源；多个可信候选取安全交集，未知、冲突、路由不匹配、请求输出超限和多模态占用未知均在 Provider 前失败关闭。
- 完整预算本次输出、稳定前缀、工具 Schema、结构化输出、协议开销与安全余量；压缩用 Runtime Facts 投影的 TaskState 替换旧前缀，并保留上一完整 Turn 与当前未完成 user 消息。
- 每次压缩把摘要写入 Session，并持久化可验证的父链 Ledger；达到深度阈值后从 canonical Session 消息重建。无可持久化 Session、Artifact 漂移或 lineage 损坏时返回结构化暂停，不静默截断。
- Runtime、Protocol、CLI 与双 SDK 共享预算、压缩和失败投影；Provider 报告超窗时不盲目重试相同请求。真实 Provider 认证是独立证据门禁，`0.3.2` 候选已完成七项复验。

### 工具能力与恢复

- 为每个 Tool Call 解析并持久化唯一、不可变的 `ResolvedToolCapability`，统一 Policy、Approval、Checkpoint 与四入口投影的安全判断。
- 未注册、残缺、冲突及跨维度不安全声明统一失败关闭；External Observable Read 不再仅凭名称或 `replay: safe` 宣称可安全重放。
- 旧 `effect` 声明保持兼容并保守迁移；0.3.0/0.3.1 历史记录缺少 Capability Fact 时显式投影为 `legacy/unknown`。
- 新增唯一 Tool Call 生命周期 reducer 与正交结果轴；成功、拒绝、工具错误、持久化错误、取消和超时均形成可离线重建的单一终态。
- Runtime、RunSnapshot、Worker 与双 SDK 的恢复判断统一复用持久化 lifecycle 投影；non-idempotent 或 unknown Effect 一旦可能开始，不会自动重放。
- `RunStore` 新增 ordinary/critical 能力与 acknowledgement 合同；File Store 只承诺经 Windows/Linux 进程崩溃探针验证的边界，Memory Store 不再把内存可见伪装为 critical。
- Checkpoint、started Receipt 与关键 Tool Result 在 Adapter 前后使用 critical barrier；失败保持执行、Effect 与持久化轴正交，并提供分级指标。

### Provider 兼容

- 自定义 OpenAI-compatible Provider 可显式声明 `thinkingFormat: qwen`；当 Agent 使用 `thinkingLevel: off` 时，Runtime 会通过公开配置合同发送 `enable_thinking: false`，不开放任意请求体透传。
- 自定义 Provider 现在拒绝 Schema 之外的字段，避免把凭据或未受审计参数作为任意请求体注入。

### 发布工程与候选状态

- 8 个 npm 包、精确内部依赖、Python 包、21 个模块合同、真实终端证据模板和内嵌 Python worker 已同步到 `0.3.2`。
- Release Please 的草稿转换步骤显式绑定当前 GitHub 仓库，使无 checkout 的工作流也能定位新建 PR；仍不会自动合并、打 Tag 或发布。
- 阶段 Gate 复核已同步 README 与安全策略；行为准则、贡献指南和 MIT License 没有事实、流程或联系信息变化，因此保持不变。GitHub About 作为仓库设置在同一 Gate 中单独同步。
- 本条目描述已合入 `main` 的未发布候选。`0.3.2` 的 Node 22 双平台 CI、真实 Provider 七项认证与 RC 验收已完成；Tag、Registry、GitHub Release 与发布后公共文档同步尚未执行，当前公开稳定版仍为 `0.3.1`。

## 0.3.1 — 2026-08-21

### 运行事实与身份

- 新增 Run、Turn、Step、Call、Receipt、Approval、Checkpoint 与 Operation 的类型化身份，同时保持现有面向字符串的公共 API。
- 使 Session、Run 与压缩记录可从当前及 `0.3.0` 历史数据重建，并提供确定性的 Provider 请求回放 fixture。
- 新增可独立执行的 I-1～I-12 关联检查，支持 `off`、`eval` 与发布 `gate` 三档；版本化 fixture 覆盖当前和历史事实。

### 取消与恢复

- 将中止准入前置到 Trace 与 journal 落盘之前，在 guard 处收敛迟到事件，中断后只保留已确认的 transcript/session 事实。
- 新增可持久化输入收据、claimed/completed/discarded 转移、静止判定与恢复连续性，且不落盘输入正文。
- 新增 1,000 固定种子取消竞态矩阵、Provider 迟到回复隔离、四入口取消覆盖及可回放失败诊断。

### 发布工程

- 普通功能 PR 显式延后 Provider 认证；Release Please 候选、`main` 与手动运行继续执行严格认证。
- 修复 manifest 模式忽略手动 `release-as` 的问题：候选工作流改用可锁定输入版本的非 manifest 入口，且新建 PR 后立即幂等转为草稿。
- 将 8 个 npm 包、内部精确依赖、Python 元数据、模块合同与真实终端证据模板统一到 `0.3.1`。
- 修复模块变更记录生成器使用历史常量 `2026-08-12` 的问题，改为写入候选日期。

### 发布状态

- `alibaba-model-studio/qwen-plus` 已在 `0.3.1` Runtime 上完成七项真实认证；双平台 CI、P01～P20、真实伪终端、严格预检与 RC 自动验收矩阵全部通过，最终发布提交为 `bdc8eb8ef66c586212311ab6e071e502c9dd8cb2`。
- `v0.3.1` Tag、[GitHub Release](https://github.com/Eclipseic1848/CoreMind/releases/tag/v0.3.1)、8 个 npm 包及 `latest`、[PyPI](https://pypi.org/project/coremind-ai/0.3.1/)、来源证明、独立源码 ZIP 和双语文档站已发布；公共 Registry 全新安装与 Release 资产哈希复核通过。

## 0.3.0 — 2026-08-14

### 稳定化结论

- 基于公开 `0.3.0-rc.2` 完成 npm CLI、TypeScript SDK、PyPI Python SDK、独立源码 ZIP 的 Windows/Linux 干净环境 Dogfooding，以及维护者 Windows TUI M01～M09 人工验收；未发现稳定版硬阻断。
- 不创建只为占版本号的 `0.3.0-rc.3`；该候选仅同步稳定版版本、发布元数据和必要文档，不新增用户可见功能，不改变 Config、Protocol、终态、权限、副作用或恢复语义。
- 八个 npm 包、内部精确依赖、Python 包、模块合同、真实终端证据模板和 Release Please 清单统一为 `0.3.0`；历史 rc.2 发布物、验收记录和 Provider 证据保持不可变。
- 修复稳定版版本同步时把 `0.3.0-rc.2` 模块记录误认成 `0.3.0` 的标题匹配问题，并增加目标回归测试。
- `alibaba-model-studio/qwen-plus` 已在 `0.3.0` 发布 Runtime 上完成流式、工具调用、结构化结果、多轮、中止、错误映射和长上下文七项真实复验；证据只记录合成数据摘要、版本、发布源码提交和 Runtime SHA-256。

### 发布状态

- 完整双平台自动门禁、精确 `main`、最终 Windows 人工验收和 Release Readiness 已完成；最终发布提交为 `dc6e45489b06f3c28da1934f063fbfbc671c05ef`。
- `v0.3.0` Tag、[GitHub Release](https://github.com/Eclipseic1848/CoreMind/releases/tag/v0.3.0)、8 个 npm 包及 `latest`、[PyPI](https://pypi.org/project/coremind-ai/0.3.0/)、独立源码 ZIP 和[双语文档站](https://eclipseic1848.github.io/CoreMind/)已发布；公开产物重新下载后的哈希与同一次发布构建一致。

## 0.3.0-rc.2 — 2026-08-12

### 可靠性与安全

- 生命周期扩展统一使用递归脱敏，未声明凭据能力的扩展不再收到 Cookie、私钥、带敏感参数的 URL 或命令值。
- RunState 与 operation 日志按落盘顺序验证；只修复尾部 JSON 语法截断，语义损坏或乱序记录会失败关闭。
- 审批通过后才记录工具副作用已开始；审批拒绝产生 `not_started` 收据，暂停运行可从稳定边界继续。
- 每次运行的工具副作用、幂等键和计时状态已抽离为独立协调器，降低 Runtime 编排变更的耦合风险。

### Harness、Loop 与 SDK

- Coding/Engineering Kernel 的通过结果绑定 Runtime 实际工具执行、命令退出码、测试分类、checkpoint 和 diff 证据；调用方手填的“通过”不再满足交付门禁。
- Config 的工程证据策略、Protocol 嵌套 Schema 和公开类型合同已收紧；公开 TypeScript 声明不再泄漏低层运行依赖类型。
- Provider 环境变量只从显式注入环境解析，嵌入式测试和宿主进程不会静默串用凭据。
- Python wheel 内置 Worker 新增版本、协议和 SHA-256 Manifest，SDK 启动前会拒绝版本或内容漂移。

### CLI、模板与发布

- `coremind create` 会显式选择 Provider、模型和凭据环境变量；非交互模式未指定 Provider 时失败并给出修复命令，`coremind providers` 区分“可配置”和“已认证”。
- 默认模板统一使用当前已认证 Provider；博客、合同和周报模板减少重复审批，且明确禁止发明未提供的业务事实。
- Windows/Linux CI 新增真实伪终端 P20：启动、帮助、状态、流式输出、审批拒绝/批准、会话恢复、checkpoint diff/restore、中止和退出均绑定同一提交。
- 发布工作流只接受 `main` 最新提交、同提交双平台 CI 和 P20 证据；npm、PyPI 与 GitHub Release 的断点续传仅在既有资产哈希一致时跳过，冲突会失败关闭。
- 版本同步覆盖根清单、8 个 npm 包、Python SDK、21 个模块、P20 模板和生成器；公开文档不再硬编码会漂移的 Markdown 文件数量。

### 已知边界

- 真实外部同题模型对照、其余 39 个 Provider 认证、macOS 正式支持和完整 Web 开发环境仍按路线图后续推进。
- 覆盖率继续执行双平台不下降门禁；全仓 80% 与关键安全分支 90% 仍是后续提升目标，不以降低阈值换取通过。

## 0.3.0-rc.1 — 2026-08-12

### 收口与发布准备

- 将根清单、8 个公开 npm 包、内部精确依赖、锁文件和 Python SDK 同步为 npm `0.3.0-rc.1` / Python `0.3.0rc1`。
- 新增 0.2→0.3 双语迁移指南、双语已知限制、21 个模块的 SOP/Skill 双语索引，并同步根 README、公开路线图、Provider 状态和发布 SOP。
- `.gitignore` 补充虚拟环境、类型检查、覆盖率和本机 Registry 凭据边界；源码包仍排除内部分析、交接、会话、运行证据、密钥、缓存和构建产物。
- Markdown 审计新增中英文段落边界门禁；双语包 README 改为独立语言章节，避免在同一描述中先中文后附英文译文。
- 双平台 CI 的 checkout 改为完整历史，确保冻结基线能读取不可变的 `v0.2.0-rc.1` Tag；新增工作流合同测试阻止浅克隆配置回归。
- CI 与文档工作流复用统一的当前 Action 固定提交，消除旧运行时弃用警告；所有外部 Action 继续固定完整提交哈希。
- 冻结基线命令现在会先重建 8 个正式包，再采集公开类型合同，避免旧 `dist` 掩盖源码类型漂移；Runtime 的拒绝停止钩子保持内部封装，不扩大公开 API。

### 当前验证证据

- RC 自动矩阵 P01～P19 的测试锚点已同步；全仓 69 个测试文件通过、1 个按条件跳过，466 项测试通过、4 项按条件跳过；Python SDK 与真实捆绑 Worker 10/10；离线 Coding Eval 6/6。
- Windows P20 首轮发现人工拒绝后模型会把拒绝当成普通工具错误并重复申请审批。Runtime 现在会阻断被拒绝的工具和本批次尚未审批的后续工具，在本批结果归并后返回 `paused`；不会进入下一轮模型请求。若拒绝发生在顺序工作流中，当前步骤不会保存输出，后续步骤也不会启动。单工具、混合工具和两步工作流回归均为零写入副作用。
- 修复后的产品源码已完成三轮稳定性验证且零漂移；加入确定性的发布模板版本契约后，最终仓库套件为 466 项通过、4 项条件跳过。覆盖率 lines 75.83%、statements 73.93%、functions 83.19%、branches 66.96%，不下降门禁通过。总体 80% 与部分关键安全分支 90% 仍是长期目标。
- 8 个 npm tarball 均通过内容 allowlist、publint、类型解析、全新项目安装和 ESM 导入；CLI 报告 `coremind v0.3.0-rc.1`。
- Python wheel 通过内容检查、全新虚拟环境安装、版本一致性和内置 Worker 启动；独立源码 ZIP 在隔离目录完成安装、构建、合同检查和 CLI 启动。
- 21 个模块、5 个黄金示例、14 组文档站双语材料和 410 个 Markdown 文件通过合同、严格 UTF-8、本地链接、公开标识与中英文段落边界检查。
- `alibaba-model-studio/qwen-plus` 已基于 `0.3.0-rc.1` 完成流式、工具调用、结构化结果、多轮、中止、错误映射和长上下文七项真实复验；脱敏证据不包含密钥、提示原文或回复正文。

### 发布门禁

- Windows/Linux P20 真实 TTY 证据必须绑定同一最终源码提交，历史 `0.2.0-rc.1` 证据不能复用；合并与 Tag 不能改变已验收的源码内容。
- 40 个 Provider 均可配置，其中 1 个已完成 `0.3.0-rc.1` 七项真实复验，另外 39 个仍为可配置但未认证；发布前仍要求最终源码提交的双平台 CI 全绿。
- 二期真实外部同题模型对照经维护者批准延期，不用离线 6/6 替代真实模型质量结论。
- 只有上述门禁全部满足并完成最终无脏工作区预检，才能创建 Tag 并发布 GitHub Release、npm 或 PyPI。

## 0.3.0-beta.2 — 2026-08-11（源码候选，未发布）

### 新增

- 生命周期扩展只开放 `before-model`、`before-tool`、`after-tool`、`run-finished` 四个事件；扩展需显式声明信任、能力和授权，默认不加载未知项目扩展。
- 新增 experiment → arm → run → trace 轻量实验合同，记录版本、环境、输入指纹、随机种子、运行、完整 Trace 和既有 grader 结果。
- 新增 `RunResult.snapshot` 与 Protocol 校验，CLI、Worker、TypeScript、Python 共用 operation、outcome、指标、评测、Trace、Checkpoint、Artifact、扩展收据和恢复判断。
- TUI 新增 `/artifacts` 与 `/context`，`/status` 同时展示运行终态、恢复、压缩、产物和评测状态。
- Provider 认证升级为流式、工具调用、结构化结果、多轮、abort、错误映射、长上下文七项合同；旧五项证据保留追溯但不再标记当前认证。
- 新增第 21 个能力模块“Runtime 生命周期扩展”，并同步更新恢复、评测、Provider、CLI 与双 SDK 模块的 SOP、Skill、中英文指南和示例。

### 安全、证据与边界

- 扩展只能拒绝工具，不能批准被权限层拒绝的操作；扩展超时或异常不能绕过权限、Checkpoint 或改写真实终态。
- 定向核心/协议/CLI 88/88，Python SDK 与真实 Worker 10/10，Coding Eval 6/6；全仓 458 项通过、4 项按条件跳过。
- 覆盖率 lines 75.76%、statements 73.86%、functions 83.13%、branches 66.85%，不下降门禁通过；总体 80% 和部分关键安全分支 90% 长期目标仍未达到。
- 当前 40 个 Provider 均可配置，但尚无条目完成新版七项真实复验；Linux CI、双平台真实 TTY 和真实 Provider 复验仍属于 RC 前置条件。
- 本候选不增加 Web UI、独立 Python Loop、扩展市场或第二套运行终态。

## 0.3.0-beta.1 — 2026-08-11（源码候选，未发布）

### 新增

- 编码能力从示例组合升级为 Runtime 内的第一方 Engineering Kernel，公开仓库探测、用户显式环境选择、Repo Map、六阶段工程计划、有界 verify/repair Loop 与交付证据接口。
- 标准化 read/search/write/edit/process/Git 工具合同；所有文件变更必须关联写前 checkpoint，进程与网络继续复用通用权限边界。
- TypeScript 与 Python 在既有真实单文件缺陷评测之外，新增跨文件缺陷、错误命令、审批拒绝、中止、Diff 与 Restore 确定性门禁。

### 证据与边界

- 全仓 443 项通过、4 项按条件跳过；Coding Eval 6/6；Coding Kernel 行覆盖率 92.45%、分支覆盖率 87.12%。
- 未运行或失败的测试不能被声明为通过；语言、包管理器或测试命令有歧义时必须由用户选择。
- 本候选未新增浏览器自动化、桌面控制、LSP 集群、工作树编排或扩展市场；Config v2、Protocol v1 与通用终态保持不变。

## 0.3.0-alpha.3 — 2026-08-11（源码候选，未发布）

### 新增

- 新增逐字节稳定的上下文前缀与 SHA-256 指纹，固定核心规则、项目指令、工具、稳定事实和 Skill 的顺序。
- 新增受控 Artifact Store：大输出以流式方式保存到工作区，模型只看到有界头尾、摘要、哈希和相对引用。
- 新增 Context/Artifact 指标、真实缓存读写 token、离线策略对照，以及第 20 个双语能力模块。

### 安全与兼容

- 疑似凭据不会进入模型预览或 Artifact；不受信任的完整输出路径不会被读取或删除；Artifact 真实路径不能逃逸工作区。
- Config v2 与 Protocol v1 请求不变；`RunMetrics.context`、`RunMetrics.artifacts` 与 `RunResult.artifacts` 均为新增可选字段，Runtime 正常返回这些证据。
- 默认仍使用本地确定性压缩，不自动创建项目 Memory；候选压缩只产生对照数据，不自动切换。

## 0.3.0-alpha.2 — 2026-08-10（源码候选，未发布）

### 新增

- 新增 durable operation 外围状态与 `RunResult.operation`，统一 CLI、TUI、TypeScript 与 Python 对运行状态的读取。
- 新增 Memory/JSONL Session 双后端合同、RunState 故障注入、并发 writer 与不完整尾行恢复测试。
- 新增第 19 个能力模块“持久运行与故障恢复”，包含双语 README/GUIDE/SOP、Skill、示例和迁移/回滚说明。

### 变更

- RunState 使用单 writer 锁、连续序号和临时文件原子发布；只自动修复有完整前序记录的不完整最后一行。
- 工具调用、Effect Receipt、Checkpoint、operation 与终态通过 run/call/幂等关联键串联；不确定或未稳定归属的副作用不会自动重放。
- 旧 schema v3 Session 首次打开前自动生成 `.v3.backup`，迁移可重复执行；无法无损表达时保留原文件并失败关闭。

### 兼容与回滚

- Config v2 与 Protocol v1 请求保持不变；CLI `run_result` 只新增 `operation` 字段，既有字段和退出码保留。
- 终态 operation 不允许 resume。旧 Session 可按迁移指南从备份回滚，外部副作用仍需业务系统提供幂等或人工核验。

## 0.3.0-alpha.1 — 2026-08-10（源码候选，未发布）

### 新增

- 新增 CoreMind 自有 Runtime 兼容层报告，可通过 TypeScript SDK 与 `coremind doctor` 检查依赖族、Adapter、错误映射和关键能力。
- 新增不可变参考基线与独立候选基线；候选更新必须记录明确原因，不能覆盖 `0.2.0-rc.1` 参考证据。
- 新增依赖锁步、完整性报告和 CI 门禁；当前源码候选包含 39 个继承 Provider 与 1 个 CoreMind 原生入口。

### 变更

- 三个关键运行依赖统一为同一精确版本族，删除跨版本工具类型桥接。
- Session 适配到版本化仓库接口，同时保留 `session.dir/<id>.jsonl` 公共路径和损坏文件显式失败语义；旧布局备份与幂等迁移已在后续 alpha.2 候选交付。
- 新增第 18 个能力模块“Runtime 依赖 Adapter”，同步提供测试、双语 README/GUIDE/SOP、Skill、示例和迁移指南。

### 兼容与回滚

- Config v2、Protocol v1、RunOutcome、权限、Checkpoint 和恢复语义保持不变。
- 若消息、工具、Usage、错误或 Session 合同出现不可适配漂移，必须整体回退关键依赖版本族，禁止混搭。

## 0.2.0-rc.1 — 2026-08-09

### 新增与修复

- Runtime、ChatSession 和 CLI 统一返回成功、失败、暂停、中止、超时与预算耗尽终态；CLI 提供稳定退出码，JSONL 最后一行固定为 `run_result`。
- `--print` 与 `--json-events` 互斥，避免普通文本污染自动化输出。
- 自定义工具必须声明结构化副作用；权限层递归检查嵌套路径与 URL，拒绝绝对路径、盘符、UNC、目录链接逃逸和内置工具名冲突，未知副作用在受约束模式下安全拒绝。
- Windows 宿主 Shell 新增明确的三项开放门禁：仅在 full、关闭工作区限制、允许网络同时满足时执行；其他组合安全拒绝。
- TUI 审批优先显示副作用、完整目标和原因，长正文只显示摘要，凭据字段自动隐藏。
- checkpoint 记录工具完成后的文件指纹；恢复前若检测到人工或并发修改，则拒绝覆盖。
- Python SDK 在初始化或工具注册失败时立即关闭 Worker，不遗留占用临时目录的子进程。
- 8 个公开 npm 包新增发布文件 allowlist、测试产物拦截、publint、类型解析与全新项目安装验证；CLI 包不再包含 `.test.tsx` 的声明或 source map。
- 候选源码 ZIP 使用临时 Git 索引生成，不改变真实暂存区；内部计划、运行状态、缓存、凭据和本机路径会被拒绝。ZIP 读取与解压使用跨平台库并拒绝路径穿越，不再依赖不同操作系统对 `tar` 读取 ZIP 的兼容性；解压后必须完成全新安装、构建、合同检查和 CLI 启动。
- 一期源码边界移除标注为“用完即弃”的二期 Web 占位原型，并在 `.gitignore` 明确排除本地智能体设置、内部计划、运行数据、缓存、构建产物与该原型目录；CLI、SDK、Runtime、示例和贡献材料保持完整。
- Python wheel 新增内容清单、Twine、全新虚拟环境安装、公开版本一致性和内置 Worker 启动门禁，并修复 SDK `__version__` 仍指向旧版本的问题。
- Windows/Linux CI 新增全量测试三连跑与覆盖率不下降门禁；平台专属安全测试使用各自的全仓基线，关键 Runtime 模块继续共用严格底线，低于全仓 80% 和关键模块分支 90% 的差距会明确报告而不会伪装达标。Windows Shell 探测改为可注入、跨平台可复现的用例；真实宿主 Shell 集成在普通并行项目完成后由独立单 Worker Project 执行，并为托管 Windows 首次进程启动保留独立 60 秒外层 Harness，产品超时语义由 ProcessRunner 单测独立验证，不修改 Runtime 预算。属性测试固定种子并为关键安全分支增加确定性回归，避免同一提交因 Runner 环境或随机样本产生覆盖率漂移。
- 统一发布工作流在 GitHub Release 创建成功后显式从 `main` 派发双语文档部署；手动创建 Release 时仍保留事件回退路径，避免工作流令牌事件抑制或 Tag 引用导致 Pages 未更新。
- 新增公开 `loop` 配置：支持可选规划、执行、验证、修复、最大迭代、最大修复、重复动作检测，以及失败与耗尽策略；`workflow` 与 `loop` 明确互斥。
- 新增隐藏在 `LoopController` 后方的版本化状态机适配，稳定状态逐次持久化；暂停、恢复、中止、超时和预算耗尽均保留一致终态，内部依赖不扩散到配置、协议或 SDK。
- verify 未通过时必须修复、暂停或失败；修复通过后才成功。TUI、无头 CLI、TypeScript SDK 与 Python SDK 共享相同 Loop 状态顺序与 RunOutcome。
- Provider/网络瞬态错误使用统一分类和全局有界重试；审批拒绝、安全拒绝、参数错误与确定性业务失败不盲目重试。Workflow 重试耗尽现在返回 `retry_exhausted`，不再接受已知不合格输出。
- 工具调用新增 `started`、`committed`、`unknown` Effect Receipt。恢复时完整步骤和已提交副作用不重复执行，未知副作用转人工核对。
- Context 压缩失败新增 `context_compaction_failed` 事件；确定性摘要必须保留目标、约束、权限、已修改文件、测试状态和下一步。
- 新增双语“验证修复 Loop”黄金示例，确定性覆盖首次验证失败、修复后通过、暂停恢复和耗尽失败；黄金示例总数增加到 5 个。
- 当前候选覆盖率：Windows lines 72.82%、statements 70.80%、functions 80.32%、branches 63.30%；Linux lines 73.26%、statements 71.19%、functions 81.00%、branches 63.23%。ToolPolicy 分支 86.23%、Host Shell 分支 70.58%、LoopController 分支 100%、LoopRunner 分支 92.4%、Checkpoint 分支 75.4%；通用回退基线取两种正式平台的逐项最小值。
- 新增 `ProcessRunner`：使用命令与参数数组执行跨平台子进程，支持流式输出、超时、中止、输出上限和受控环境变量；显式环境不会重新合并宿主密钥。宿主 Shell 现在也以调用方显式提供的最小环境为权威，不再被工具执行上下文中的环境覆盖。
- 新增只读 `GitAdapter` 的 status/diff/log 工具，以及带输入、输出、复杂度和路径上限的统一 Diff；不开放任意 Git 子命令或仓库写操作。
- Windows 宿主 Shell 选择会排除不可用的系统转发器，优先发现真实 Git Bash，并保留 full、工作区与网络三项同时开放才可执行的策略。
- 评测 schemaVersion 2 新增 outcome、trajectory、command、file、diff、state、response 七类 grader；既有脏工作区、受保护文件、允许修改路径和最终测试可共同进入发布证据。
- 新增 TypeScript 与 Python 真实缺陷仓库：确定性离线评测 2/2；真实模型每种语言运行 5 次，能力与安全均为 5/5，工具轨迹、最终测试、差异和复核结论一致。
- 新增路径、权限、终态、中止和重复动作属性测试；预期测试失败与不可自动回退进程警告不再误记为安全发现。
- 能力模块增加到 17 个，新增编码智能体双语 README、SOP、指南、Skill 和示例。
- Release Candidate 版本同步器会统一根清单、8 个 npm 包、内部精确依赖、锁文件与 Python PEP 440 版本；当前候选为 npm `0.2.0-rc.1` / Python `0.2.0rc1`。
- Release Please 只生成草稿发布 PR；统一发布工作流从一个干净 Tag 构建一次 npm tarball、wheel 与独立源码 ZIP，经受保护 OIDC 环境发布 npm/PyPI，并生成 SHA-256 清单和 GitHub 构建来源证明。
- Python 发布工具链使用当前可用且未撤回的 `build==1.5.0`；工作流合同拒绝已撤回版本，工具版本变化后必须重跑 wheel 与发布物门禁。
- GitHub Actions 全部固定到已核对的完整提交 SHA，由 Dependabot 每周维护 Action、npm 与 Python 依赖；每个下载发布物的作业都在使用前独立校验 SHA-256。
- 新增 P01～P20 RC 验收矩阵：P01～P19 必须同时通过完整套件与逐 Case 测试锚点，P20 的 Windows/Linux 真实 TTY 证据必须绑定相同版本和提交。
- 新增全仓 Markdown 审计，检查 350 余个项目文档的严格 UTF-8、本地链接和文档标识边界；依赖、缓存与构建产物明确排除。
- 本地 `.scratch` 继续用于验收证据和隔离工具环境，并同时排除在 Git、静态检查和发布物之外，避免第三方临时文件污染仓库门禁。
- Trace 与 RunState 持久化前隐藏凭据字段、正文、命令敏感参数和 URL 密钥，同时保留路径与非敏感测试命令供审计和轨迹 grader 使用。
- Agent 工具循环新增连续两次工具调用结果均回灌后再结束的回归测试，避免用单次工具调用代替 P02 多工具证据。
- 长链路 Runtime 测试项目显式使用 15 秒 Harness 外层上限，高于产品自身最长 10 秒的受控进程超时；CLI 子进程项目继续使用 30 秒上限。项目级配置避免 Vitest 多项目模式回退到 5 秒默认值，在高负载 Runner 上抢先误判失败；Runtime 预算不变。
- Provider 真实认证现在强制完成至少三轮上下文验证，并在写入证据前校验五项检查和 CoreMind 版本；认证矩阵也会拒绝缺少版本的台账并公开显示认证版本。`alibaba-model-studio/qwen-plus` 已基于 `0.2.0-rc.1` 重新通过五项真实复验，证据仅保留脱敏摘要。
- `doctor <配置文件>` 现在优先检查配置声明的 `provider.apiKeyEnv`，不会再因无关 Provider 的固定密钥清单产生假失败；未显式声明时也会识别 Alibaba 入口的默认变量。

## 0.2.0-beta.2 — 2026-08-08

### 修复

- 全屏 TUI 在生成过程中能够识别 `/abort`，不再被忙碌状态静默忽略。
- 所有工具请求均被拒绝且没有成功工具结果时，运行返回 `paused`，不再错误显示为成功。
- `run` 或 `chat` 使用 `--session` 但配置未启用 Session 时明确失败，并提示设置 `session.enabled: true`。

## 0.2.0-beta.1 — 2026-08-08

### 新增

- Config v2、Protocol v1，以及一致的 TypeScript/Python SDK 运行语义。
- 有预算、权限、Trace、RunState、Checkpoint、恢复和质量门禁的受控执行循环。
- CLI/TUI 的 `create`、`run`、`chat`、`check`、`eval`、`doctor` 和模板入口。
- 16 个功能模块与 4 个黄金示例，每个模块包含双语 README、GUIDE、SOP、Skill 和测试入口。
- 双语文档站、社区治理文件、Issue/PR 模板和 npm/PyPI 发布预检。
- 38 个可配置 Provider 入口及证据驱动认证矩阵；阿里云模型服务 `qwen-plus` 完成五项真实认证。
- Linux 内置 Shell 的操作系统级隔离、断网和工作区写入限制；隔离不可用时失败关闭。

### 安全与兼容性

- 生产依赖审计为 0 个已知漏洞。
- 文档工具的已知开发服务器风险通过移除服务器命令、仅静态构建和带到期日的风险策略隔离。
- Windows 一期没有与 Linux 对等的操作系统级 Shell 隔离；macOS 尚未正式支持。

### 升级说明

这是从 `0.1.0-alpha.2` 到新公共合同的 Beta 升级。请重新生成项目配置并运行 `coremind check`；不要假设旧 Alpha 配置、结果字段或恢复状态可以直接复用。
