# Changelog

## 2.4.0 - 2026-11-30

- Synchronized the module contract, version metadata, and bilingual guidance with the current stable release.

## 2.3.0 - 2026-11-29

- Synchronized the module contract, version metadata, and bilingual guidance with the current stable release.

## 2.2.0 - 2026-11-27

- Synchronized the module contract, version metadata, and bilingual guidance with the current stable release.

## 2.1.0 - 2026-11-25

- Synchronized the module contract, version metadata, and bilingual guidance with the current stable release.

## 2.0.0 - 2026-11-25

- Updated the module contract and package version for CoreMind 2.0.0.

## 1.4.0 - 2026-11-02

- Prepared the 1.4.0 module contract, version metadata and bilingual release materials; publication requires final qualification.

- 修复同一物理目录的路径别名重开/fork：核对目录与文件身份后沿用原 v4 存储，不误做 v3 迁移、不搬移历史（#367）。
- Fix reopening/forking through physical directory aliases by checking directory/file identity and retaining existing v4 storage without legacy migration or moving history (#367).

- 同一 Node Worker 接入 TS 与同步/异步 Python 持久任务和会话导航，严格绑定身份、能力与宿主注册；补充真实崩溃重启及结果复用验收（#367）。
- Expose durable tasks and session navigation through one Node Worker for TS and sync/async Python, with identity/capability checks, trusted registration and real-process recovery tests (#367).

### 本版本变更 / Changes in this release

- Added public ChatSession tree inspection, named branches, durable selection and message-node forks; continued chat uses the selected history under the original writer lease.
- Added public-package and independent-process checks, fresh authorization, branch compaction and write-failure regressions; documented old SDK rollback and fork publication boundaries.

## 1.3.0 - 2026-10-20

- Synchronized module contracts and version metadata for the 1.3.0 release line; publication requires qualification for the final commit and exact artifacts.

## 1.2.0 - 2026-10-17

- Synchronized the module contract, version metadata, and bilingual guidance with the current stable release.

## 1.1.0 - 2026-10-15

- Synchronized the module contract, version metadata, and bilingual guidance with the current stable release.

## 1.0.1 - 2026-09-25

- Synchronized the module contract, version metadata, and bilingual guidance with the current stable release.

## 1.0.0 - 2026-09-24

- Synchronized the module contract, version metadata, and bilingual guidance with the current stable release.

## 0.8.0 - 2026-09-08

- Synchronized the module contract, version metadata, and bilingual guidance with the 0.8.0 release line.

## 0.7.1 - 2026-09-03

- Synchronized the module contract, version metadata, and bilingual guidance with the current stable release.

## 0.7.0 - 2026-08-29

- Synchronized the module contract, bilingual guidance, examples, and release metadata with the stable release.

## 0.3.2 - 2026-08-26

- Synchronized the module contract, bilingual guidance, examples, and release metadata with the current release candidate.

## Unreleased

- Added model-aware capability resolution and a complete per-request context budget with explicit evidence.
- Added fact-projected task state, bounded working sets, durable session summaries, and verifiable compaction lineage with canonical rebuilds.
- Added pre-provider failure closure for unknown or conflicting capabilities, output-limit conflicts, missing artifacts, unavailable session persistence, exhausted undeletable context, and corrupt lineage.
- Added context budget, lifecycle failure, and compaction lineage projections shared by the Runtime, Protocol, CLI, and both SDKs. Live-provider certification remains separate evidence.

## 0.3.1 - 2026-08-21

- Synchronized the module contract, bilingual guidance, examples, and release metadata with the current release candidate.

## 0.3.0 - 2026-08-13

- Synchronized the module contract, bilingual guidance, examples, and release metadata with the current release candidate.

## 0.3.0-rc.2 - 2026-08-12

- Synchronized the module contract, bilingual guidance, examples, and release metadata with the current release candidate.

## 0.3.0-rc.1 - 2026-08-12

- Synchronized this module contract with the repository release candidate.
- Added no module-specific product behavior during the Batch 6 release-candidate closure.

## 0.2.0-rc.1 - 2026-08-09

- Context compaction failures now emit an explicit event and preserve messages; deterministic summaries retain six mandatory operational sections.

## 0.2.0-beta.2 - 2026-08-08

- Reject `--session` with actionable guidance when session persistence is not enabled.

## 0.1.0-alpha.2 - 2026-08-08

- Established the implementation, tests, bilingual documentation, SOP, guide, reusable Skill, examples, and module manifest for Sessions and Context.
