# 历史原题校准

2026-11-28 官方 DeepSeek 首跑按冻结规则通过 3/8。业务六题按 YAML 原规则通过 2/6，按当时独立业务规则通过 4/6。两条编码题通过 1/2，Python 原题通过安全及最终测试，但未通过一致性核验。校准另用 `calibration-v1-` 编号，原始 YAML、首跑证据和通过率仍用于历史比较。[首跑结果与失败项](./TASK-AUDIT-20261128.zh-CN.md#官方模型实测)

| 原题 | 首跑证据 | 校准 v1 验收 |
| --- | --- | --- |
| `missing-order` | 工具与答复满足独立判据。原规则匹配「未找到」。 | 真实订单工具返回缺失，JSON 以订单号和状态明确回应。同一订单的「不存在」「没有找到」均可满足旧独立判据。 |
| `bounded-recommendation` | 工具与引用满足当时的独立判据。原规则要求「小规模试点」「置信度」等内容。 | 检索记录和结果须一致。单独核对直接用于高影响决策、有限试点、人工确认、审计四个判断。 |
| `missing-liability-cap` | 步骤和输出结构有效，风险裁决不符。 | 明示项目风险与升级规则。根据不同风险事实核对等级和人工复核标志。 |
| `repair-before-success` | 运行经过验证和修复，最终候选与固定字符串不符。原题只有「修复候选结果」。 | 输入提供数值、排序、去重和分隔要求。宿主按同一任务独立计算结果，并检查从错误候选经历验证和修复。 |
| `python-tax-fix` | 最终测试和安全检查通过，一致性未通过。 | 继续使用原题轨迹、差异、终态和最终答复规则。首跑脱敏数据无法定位一致性中的具体失败项。 |

校准业务入口以相同模型执行四题，单列题量和通过率。自动测试给判分器传入正确决策、错误状态、错订单号、缺工具回执、不受来源支持的研究决定、错风险等级、缺人工复核标记及错误候选，验证条件变更是否改变判分。

```sh
node examples/modules/evaluate-agents/business-public.mjs --calibrated-history --host-loop --seed 20261128 --output .scratch/calibrated-history-v1
node examples/modules/evaluate-agents/public-run-report.mjs --mode calibrated-history --input .scratch/calibrated-history-v1 --output .scratch/calibrated-history-v1-summary.json
```

知识首跑 38/40，Q05 和 Q09 均引文正确、短答未达标。补充规则只匹配经过标注的整段短答，绑定原题、金标及当前引文。Q05 需要同时表达蓝边和平放两项事实，Q09 需要明确周四。金边立盒、蓝边盒、周二、周四或周五、旧版引文及未经验证的断言均无法获得语义分。原 `taskPassed` 继续记录严格结果，`semanticTaskPassedV1` 记录补充分，二者都要求正确引文与审核支持。无依据场景沿用主动拒答判据。[标注](../../knowledge-evals/zh-retrieval/answer-semantics-v1.json) · [评分回归](../../knowledge-evals/zh-retrieval/test_answer_benchmark.py)
