# CoreMind 任务验证与泛化评测 · 2026-12-04

评测对象是 CoreMind 框架、随仓库交付的业务样例和评测工具。原版为 `c55cf6e8`。本文把有输入、配置和独立预期的任务作为可重新验收的原题，只有事件的历史按可恢复性与终态统计。受控生成题使用真实执行器、受控的模型返回和独立预期。官方 DeepSeek 使用仓库自己的凭据和既有预算，绑定原始提交与 [GitHub 全量运行](https://github.com/Eclipseic1848/CoreMind/actions/runs/47310498666)。[脱敏逐题成绩及原件哈希](evidence/task-audit-20261204/summary.json)

## 1. 现状诊断

CLI 和 TypeScript SDK 进入同一 Node Runtime，Python SDK 经 stdio Worker 进入相同执行链。配置层解析 YAML/JSON、校验工作流与引用。Orchestrator 分派节点、保存输出，LoopRunner 管理执行、验证、修复及预算。工具、Skill、知识、长期记忆和本体由宿主按需装配。RunState 和事件记录运行终态，业务预期由独立评分器验收。[配置 Schema](../../../packages/coremind-config/src/schema/workflow.ts) · [工作流](../../../packages/coremind-runtime/src/orchestrator.ts) · [Loop](../../../packages/coremind-runtime/src/loop-runner.ts) · [持久任务注册](../../../packages/coremind-runtime/src/task-session.ts)

| 类型 | 核心输入与新增成本 |
| --- | --- |
| 持久任务 `counter`、`alarm-demo`、`example`、`lookup` | 宿主注册 type、version、initialPhase、checkpointSchema、phases，可提供 migrate。前三类接受整数检查点；lookup 接受仅含非空 id 的对象，长度上限 64。以公开 SDK 运行阶段、提交和恢复。 |
| 工作流 `prompt`、`call`、`parallel`、`if`、`switch` 及顶层 Loop | 各节点均需非空 id。Loop 需要 execute、verify、repair。prompt/call 带 agent、input，可带 saveAs 和 retry；parallel 带 steps；if 带 condition、then、可选 else；switch 带 on、cases、可选 default。Loop 的 verify 可为 Agent 或宿主验证。新增语法须同时更新 Schema、遍历、引用校验和执行分派。 |
| 7 项黄金业务及编码分组 | 订单号及订单集，研究查询及来源，合同原文及演示风险规则，候选及验收规则，销售 CSV，TypeScript 折扣或 Python 税费项目及目标／回归测试。评测输入依次为 faq-order-assistant 的 prompt、orders；bounded-research-agent 的 prompt、source；contract-review-workflow 的 prompt 和可选分阶段 responses；verified-repair-loop 的 prompt、responses、maxRepairs、onFailure；python-data-analysis 的 prompt、csv；typescript-defect 和 python-defect 的 language、sourceVariant、arguments 和 tag。夹具参数只描述评测数据，不要求业务调用者传入模拟结果。 |
| 知识检索 | 查询、身份范围、生效日期、文档状态及可引用资料。独立金标需说明目标证据或应拒答原因。 |

18 个名称中既有可注册类型，又有配置语法和评测标签。未发现 Runtime 按这 18 类题号返回预设答案。原合同夹具固定给高风险，编码夹具固定匹配旧源码，黄金 Loop 用 `candidate-fixed` 表示验收通过。前两项已改进，最后一项作为明确的演示约定保留。持久任务的产品入口支持注册，泛化脚本仍然枚举四种类型，并将 lookup 与数值检查点分开生成。字符串任务还要登记自己的输入样本和独立预期，不能沿用数值加二的断言。[持久任务泛化脚本](durable-generalization.mjs)

### 历史任务的可复原性

以 2026-12-04 09:50:56 UTC 为盘点截止时间。仓库根目录、四个黄金项目及 CLI 测试目录共 2,390 份不同运行，2,292 份可由当前存储协议投影。2,276 份保有终态，其中 1,745 成功（76.67%）、528 失败、3 中止；另 6 暂停、10 中断。其余 98 份不符合当前记录契约。1,979 份留有初始提示及配置指纹，内联完整配置为 0。根目录的 337 份是其中一个子集，336 份可投影。运行成功终态只反映执行框架的记录。

补充归档找到 706 份，664 份可投影。5 份是同运行编号、同内容的副本，47 个运行编号存在不同内容。全部目录按“运行编号、字节摘要”共 3,091 个不同组合，其中 2,956 个可投影、131 个被当前协议拒绝、4 个 JSON 语法损坏；原件保留，不从较新的轨迹推断旧任务的业务答案。另有 359 份旧渠道业务回执，166 个题号。13 份服务回执的原文摘要全部一致，原记录通过 8/13；早期编码 64 题有 83 次留存尝试，首次通过 51/64，逐题最后一次尝试通过 63/64。其原记分为 241/359，在此次原版评分器上重判为 230/359，11 项变动涉及销售与研究。相同 359 份原件用最终订单评分再次重判，逐条结论与原版评分器一致。另有 13 道有金标的知识原题，回放可答 7/7、拒答 6/6；留存的两轮官方归档原成绩为 271/304、274/304。六目录的 98 个投影问题中，1 个非法记录、73 个事件载荷被拒、24 个遥测配置事实被拒。20 份旧配置哈希核对一致，它们及 5 份当前黄金配置均未直接匹配日志中保留的 1,979 个起始指纹。旧归档、冻结原题、可重放日志的分母各自独立。

## 2. 泛化测试设计

同一 seed `20261130` 比较代码修改前后，使用稳定编号对照输入、类型、类别和期望。题型覆盖正常输入、边界、缺参、多参、错型、约束、组合和夹带指令的字面文本。工作流的每种类型都检查八类场景；其他类型按业务契约覆盖适用情形。原业务套件许多类型由 8 个模板乘 4 组值组成，同模板内仅改变编号或金额的题不会被解释成独立业务场景。另一个 seed 的结果单列。各类型计数见第 5 节。

## 3. 问题与处理

| 优先级 | 证据 | 处理 |
| --- | --- | --- |
| 高 | 条件右侧含 contains 或 == 会抢占前面的真实运算符，影响分支、重试和 Loop 验收 | 按配置模板中最先出现的运算符分割，再分别插值。新增正确与错误选择的对照。 |
| 中 | 阶段结果显式带 documents:null 或 entries:null，任务仍被标记完成 | 在现有校验中拒绝显式空值、保留最近的合法检查点。省略或空数组仍可提交。 |
| 中 | 合同流程全走完但 12/32 题结论错；编码两种语言各有 16/32 题无法定位源码 | 合同阶段传递实际原文；用限定的演示规则处理已知类别。编码样例根据读取的函数生成最小编辑，并由宿主独立重跑目标和全量测试。 |
| 中 | 替换已通过的题目或改掉预期，可以躲过旧的数量门槛。原日志盘点只读一个默认目录 | 按相同 seed 逐题对照。写候选前检查基线物理目录、题数与通过数，新报告还校验 SHA-256。缺席、改题、退化均令比较失败。显式多目录投影保留同号不同内容及错误计数。 |
| 中 | 查无订单评分可能接受自相矛盾的状态；公开回执有时仅显示冻结 YAML 的总分 | 为矛盾回报单列回归；新回执保留脱敏的原判据分项。旧回执没有保留的细节继续标记未知。 |

## 4. 代码与复跑

[业务生成及评分](business-generalization.mjs) · [覆盖与逐题对照](coverage.mjs) · [一键入口](generalization.mjs) · [多目录日志清点](inventory-run-stores.mjs) · [扩展指南及可运行任务示例](README.zh-CN.md)

```sh
npm run eval:generalization -- --seed 20261130 --output .scratch/original
# 切换至候选代码后，读取刚才保留的同批原件
npm run eval:generalization -- --seed 20261130 --baseline .scratch/original/report.json --output .scratch/candidate
```

检索使用锁定的本地 BGE-M3 权重。Python 环境应匹配当前组件依赖。沿用 11 月旧环境的首次运行有 9 项历史能力失败，其中包括 MCP 与记忆客户端接口不匹配；完整原始回执予以保留。后续使用当前锁定的 MCP 2.3.0、Hindsight 客户端 1.3.1、Qdrant 客户端 1.20.0 和 Docling 2.156.0 复核。

## 5. 优化后验证结果

最终代码为 `573f06e96b84a6043023abeed3e0e26a21b04d4f`。两个种子均在该提交的干净源码上执行。源代码与扩展指南见 [PR #591 差异](https://github.com/Eclipseic1848/CoreMind/pull/591/files)。

| 验收 | 原版 | 候选 |
| --- | --- | --- |
| 冻结 YAML 原题离线 | 8/8 | 8/8 |
| 固定种子生成矩阵 | 608/652（93.25%） | 681/681（100.00%），其中 608 个原通过用例全部保留，原先失败的 44 题全部通过，另有 29 道新增题 |
| 独立种子 20261204 | 未运行同口径对照 | 681/681（100.00%）；与第一个种子按题号对齐有 520 组输入不同 |
| 过去的能力检查 | 锁定依赖后 20/20 | 20/20 |
| 独立业务验收 | 13/13 | 13/13 |

| 核心类型 | 原版 | 候选 |
| --- | ---: | ---: |
| `durable/counter` | 41/41 | 43/43 |
| `durable/alarm-demo` | 41/41 | 43/43 |
| `durable/lookup` | 41/41 | 43/43 |
| `durable/example` | 41/41 | 43/43 |
| `workflow.prompt` | 40/40 | 44/44 |
| `workflow.call` | 40/40 | 44/44 |
| `workflow.parallel` | 36/36 | 36/36 |
| `workflow.if` | 40/40 | 44/44 |
| `workflow.switch` | 36/36 | 36/36 |
| `loop` | 36/36 | 40/40 |
| `bounded-research-agent` | 32/32 | 32/32 |
| `contract-review-workflow` | 20/32 | 37/37 |
| `faq-order-assistant` | 32/32 | 32/32 |
| `python-data-analysis` | 32/32 | 32/32 |
| `python-defect` | 16/32 | 32/32 |
| `typescript-defect` | 16/32 | 32/32 |
| `verified-repair-loop` | 32/32 | 32/32 |
| `knowledge.retrieval` | 36/36 | 36/36 |

完整受控轮的分套件耗时为 capabilities 659.5 秒、history 143.2 秒、durable 31.7 秒、workflow 0.1 秒、business 163.5 秒、business-acceptance 7.2 秒、retrieval 13.6 秒。历史测试、集成能力与生成题不可相加计算业务正确率。11 个历史回归命令全部通过，其中 Node 黄金及编码测试新旧均为 18/18，持久任务从原来的 155/155 增至 158/158。

**官方 DeepSeek 业务实测。** 使用 `deepseek-flash`，仅在原主线执行一次完整矩阵，未调用本地聊天模型。共执行 304 次比较，268 次通过（88.16%），包括 272 个不同题号；32 个 Loop 变体同时测试文本验证与宿主验证。候选提交的官方模型通过率仍待独立复测。该次四路并发工作流墙钟耗时 231 秒。

| 场景 | 通过 | 逐题耗时 P50 / P95 | 主要失败 |
| --- | ---: | ---: | --- |
| 业务与冻结业务原题 | 145/166 | 2.186 / 4.430 秒 | 9 次无进展、3 次耗尽、3 次输出超限、6 次执行完成但业务或冻结判据失败 |
| 编码 | 59/66 | 8.604 / 9.626 秒 | 7 个 TypeScript 变体因权限拒绝暂停；其中一项独立测试、改动范围和数值均正确。摘要无法定位所拒工具与步骤 |
| 知识 | 37/40 | 原回执缺逐题耗时 | 30 个可答题均有正确引文，严格答案通过 27 个；10 个拒答题全部通过。含已有语义别名时 39/40，Q01 缺独立语义标注 |
| 宿主 Loop | 27/32 | 1.111 / 1.480 秒 | 4 次无进展、1 次耗尽。文本验证同 32 题通过 20 个，出现错误接受；宿主验收此次未观测到误收或误拒 |

官方模型的 8 个冻结原题严格通过 4 个，业务 2/6，编码 2/2。按独立业务检查则是业务 4/6，加上编码共 6/8。查无订单和研究原题各自通过独立业务检查而未通过冻结 YAML。本次公开原件缺失具体失败子项，无法据此断定原答复错误或只是表述差异。合同原题完成三阶段且输出结构有效，风险裁决与业务预期不符；原 Loop 反复拒绝错误候选后耗尽。

受控测试抓到了真实误判。两个执行器缺陷在 3 个单测文件中的结果由 97/102 变为 102/102，416 个对应泛化题由 400/416 到 416/416。订单评分的 12 对诊断答复从正确识别 12/24 提升到 24/24；两种定价样例各自原有的 32 份输入和预期逐字段未变。

| 第二种子分组 | 通过 / 总数 | 与固定种子相比输入不同的题数 |
| --- | ---: | ---: |
| durable | 172/172 | 48 |
| workflow | 244/244 | 216 |
| business | 229/229 | 220 |
| retrieval | 36/36 | 36 |

## 6. 通用性与后续建议

新持久任务通常只需注册定义和阶段函数，同时提供检查点及重新打开会话的测试。中英文扩展指南中的字符串任务已用公开 SDK 执行，状态与最终字符串断言均通过。扩展工作流语言、接入新工具、增加业务评分标准分别有独立的接口和验收。当任务缺完整配置、业务原件或独立答案时，可审核已发生的事实，无法重新证明当时的业务答案正确。

优先保留原始语义评分和独立宿主裁决，尤其是错误候选被接受、正确候选被拒绝、工具权限暂停和只有正确引文却答错问题的样本。用新题复核时应固定模型、预算和业务原件，并保留逐项失败。

### GitHub 跟踪

- [[High] 工作流比较应保留右操作数中的运算词](https://github.com/Eclipseic1848/CoreMind/issues/592)
- [[Medium] 持久任务应拒绝显式为空值的提交集合](https://github.com/Eclipseic1848/CoreMind/issues/593)
- [[Medium] 合同离线样例应传递实际条款并分开核验风险结论](https://github.com/Eclipseic1848/CoreMind/issues/594)
- [[Medium] 核验定价编码样例的实际改动与修复后回归结果](https://github.com/Eclipseic1848/CoreMind/issues/595)
- [[Medium] 历史回放按指定日志目录去重并保留同号内容差异](https://github.com/Eclipseic1848/CoreMind/issues/596)
- [[Medium] 泛化回归逐题比较原始输入、预期和已通过用例](https://github.com/Eclipseic1848/CoreMind/issues/597)
- [[Medium] 脱敏回执应指出冻结业务原题的具体失败判据](https://github.com/Eclipseic1848/CoreMind/issues/598)
- [[Medium] 查无订单评分应拒绝同一订单同时被断言已支付的答复](https://github.com/Eclipseic1848/CoreMind/issues/599)
- [[High] 用独立宿主规则复核真实 Loop 的误收及修复无进展](https://github.com/Eclipseic1848/CoreMind/issues/600)
- [[Medium] 编码任务的脱敏回执应说明权限暂停发生在哪一步](https://github.com/Eclipseic1848/CoreMind/issues/601)
- [[Medium] 给知识短答 Q01 补独立语义标注并保留原始严格判分](https://github.com/Eclipseic1848/CoreMind/issues/602)
- [[Medium] 为合成历史任务保留可复跑的配置版本与独立业务预期](https://github.com/Eclipseic1848/CoreMind/issues/603)
- [[Medium] 让新持久任务接入泛化评测时显式提供输入样本与业务预期](https://github.com/Eclipseic1848/CoreMind/issues/604)
