# 长期记忆与经验提炼

任何支持 Streamable HTTP MCP 的应用都可以单独接入记忆网关。宿主运行 Hindsight OSS 1.3.1 和 PostgreSQL，业务项目持读令牌调用 `recall_memory(query)`。同一主体在新会话中可以召回已确认的偏好，更正后再查询可以得到新版本。

宿主确定项目、主体、Agent 和会话分支，管理写入确认、更正、遗忘和经验是否生效。模型使用只读工具召回当前可见的记忆。会话历史、运行记录和知识资料仍按各自的数据合同管理。

当前源码的网关支持确认证据版本，依据变动时暂停召回受影响经验，由宿主核对后再启用。[经验与复核指南](GUIDE.zh-CN.md#按依据版本确认和复核经验)

按[组件说明](../../../components/memory/README.md)构建当前源码的 wheel，安装到宿主专用的 Python 3.12 环境，并与 1.3.1 后端配套使用。网关的运行与升级独立于业务项目、CLI、SDK、知识库和本体。旧项目仍可使用 [CoreMind 2.0.0 源码附件](https://github.com/Eclipseic1848/CoreMind/releases/tag/v2.0.0)中的脚本。

[接入指南](GUIDE.zh-CN.md)和[可运行示例](../../../examples/modules/manage-memory/README.zh-CN.md)说明记忆的权限和使用过程。[开发 SOP](SOP.zh-CN.md)列出验收条件，实现和测试路径见[模块清单](module.yaml)。
