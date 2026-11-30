<div align="center">

# CoreMind（星枢智核）

**把智能体工程经验变成新手也能执行、团队也能复用的标准。**

[![阶段](https://img.shields.io/badge/status-line%202.4.0-f59e0b)](docs/roadmap.zh-CN.md)
[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.19-339933?logo=nodedotjs&logoColor=white)](package.json)
[![平台](https://img.shields.io/badge/platform-Windows%20%7C%20Linux-2563eb)](SECURITY.md)
[![文档](https://img.shields.io/badge/docs-%E4%B8%AD%E6%96%87%20%7C%20English-7c3aed)](docs/index.md)
[![许可证](https://img.shields.io/badge/license-MIT-22c55e)](LICENSE)

CLI/TUI · TypeScript SDK · Python SDK · 配置驱动 · Harness/Loop · SOP/Skill

[快速开始](docs/guide/01-quickstart.md) · [在线文档](https://eclipseic1848.github.io/CoreMind/) · [仓库文档](docs/index.md) · [功能模块](docs/modules/README.zh-CN.md) · [供应商矩阵](docs/providers/README.zh-CN.md) · [参与贡献](CONTRIBUTING.md) · [English](README.en.md)

</div>

CoreMind 是面向业务项目的智能体框架。你可以先用一个模型和一份 `coremind.yaml` 跑通任务，再按需接入知识检索、Hindsight 记忆、Skill、工具或本体。CLI/TUI、TypeScript SDK 和 Python 同步、异步 SDK 共用同一个 Node.js Runtime，执行相同的权限、预算和恢复规则。

## 快速开始

在 Windows 或 Linux 上安装 Node.js 22.19 或更高版本。以下命令使用固定版本的 CLI 创建一个只有 `coremind.yaml` 的项目。制品可用性见[发布页](https://github.com/Eclipseic1848/CoreMind/releases/tag/v2.4.0)。

```sh
npx --yes coremind-cli@2.4.0 create my-agent --runtime-only --provider deepseek --model deepseek-flash
cd my-agent
```

在当前终端设置环境变量 `DEEPSEEK_API_KEY`，然后运行下面的命令。它会向 DeepSeek Flash 发送一条提示。想先离线试用，可运行使用本地模拟服务的[五个示例](examples/golden/README.zh-CN.md)。

```sh
npx --yes coremind-cli@2.4.0 run coremind.yaml --prompt "请只回答 OK"
```

| 在已有应用中使用 | 安装与示例 |
| --- | --- |
| TypeScript | `npm install --save-exact coremind-ai@2.4.0`，从 [TypeScript 最小示例](examples/modules/configure-coremind/runtime-only.mts)调用 Runtime。 |
| Python 3.10 及以上 | `python -m pip install coremind-ai==2.4.0`，用 [Python 最小示例](examples/modules/configure-coremind/runtime_only.py)运行同步或异步调用。安装包自带 Worker，运行时仍需 Node.js。 |

## 选择需要的能力

| 业务需要 | 从哪里开始 |
| --- | --- |
| 从资料中给出带出处的答案 | [知识服务](examples/modules/manage-knowledge/README.zh-CN.md)支持资料导入、检索、引文回查及撤回。 |
| 让智能体记住已确认的信息 | [Hindsight 记忆](examples/modules/manage-memory/README.zh-CN.md)支持保存、召回、更正及遗忘。 |
| 教智能体按团队流程办事 | [Skill](docs/guide/03-skills.md)可固定版本并按需加载。[工具](docs/modules/build-tools/GUIDE.zh-CN.md)接入业务系统，受权限和预算约束。 |
| 根据业务对象、关系与约束执行动作 | [本体服务](examples/modules/manage-ontology/README.zh-CN.md)支持对象映射、约束校验、动作回执及对账。 |
| 编排多步任务、排查运行结果 | [工作流](docs/modules/design-workflows/GUIDE.zh-CN.md)组合顺序、并行、条件或验证修复步骤。[持久任务](docs/guides/durable-tasks.zh-CN.md)保存进度，[Trace](docs/modules/inspect-agent-traces/GUIDE.zh-CN.md)记录执行过程。 |

知识、记忆和本体由独立的 MCP 服务提供，可分别安装、部署和升级。2.4.0 配套的三个 PyPI 包均为 0.1.2。[按需加载指南](docs/guide/06-capability-construction.md) · [独立部署与恢复](examples/optional-components/README.zh-CN.md)

## CoreMind 2.4.0

工作流可跨步骤引用多语言输出名。持久任务对无效阶段结果返回稳定错误码。CLI 统一终端退出行为，Python 聊天默认使用项目配置的 Agent，并允许调用方显式指定。

- **安装制品**　公开状态和 SHA-256 以发布页为准。[GitHub Release](https://github.com/Eclipseic1848/CoreMind/releases/tag/v2.4.0) · [npm CLI](https://www.npmjs.com/package/coremind-cli/v/2.4.0) · [PyPI SDK](https://pypi.org/project/coremind-ai/2.4.0/)
- **升级**　迁移指南说明 Python 默认 Agent、工作流校验和独立服务的升级与回退。[升级与回退](docs/migrations/2.2-to-2.4.zh-CN.md) · [变更历史](CHANGELOG.md)
- **评测证据**　评测分别记录确定性回归和官方模型实测。认证按具体 Runtime 版本与模型查阅。[评测结果与限制](examples/modules/evaluate-agents/TASK-AUDIT-20261130.zh-CN.md) · [供应商矩阵](docs/providers/README.zh-CN.md)

## 文档与社区

[CLI 指南](docs/guide/05-cli-usage.md) · [配置指南](docs/guide/02-configuration.md) · [功能模块](docs/modules/README.zh-CN.md) · [SOP 与 Skill 索引](docs/modules/SOP-SKILL-INDEX.zh-CN.md) · [公开路线图](docs/roadmap.zh-CN.md)

[参与贡献](CONTRIBUTING.md) · [社区行为准则](CODE_OF_CONDUCT.md) · [安全策略与漏洞报告](SECURITY.md)

CoreMind 采用 [MIT 许可证](LICENSE)。依赖与第三方组件的许可证声明见[第三方声明](THIRD_PARTY_NOTICES.md)。
