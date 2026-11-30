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

### 本版本变更 / Changes in this release

- Added durable sleepUntil/nextWake/wake with deadline checks, sleep-bound idempotency, cancellation and cold-process recovery. Waiting preserves all execution timeouts. Added host alarm example, bilingual guidance, compatibility notes and ADR 0027; original CI and merge qualification remain required. ([#364](https://github.com/Eclipseic1848/CoreMind/issues/364))

- Exported TaskSession, TaskDefinition and related task contracts through coremind-ai. Added start/query/resume/cancel, explicit state migration and existing Runtime governance; unresolved Run windows fail closed. See the bilingual durable task guides. This is not a release claim. ([#363](https://github.com/Eclipseic1848/CoreMind/issues/363))

## 1.3.0 - 2026-10-20

- Synchronized module contracts and version metadata for the 1.3.0 release line; publication requires qualification for the final commit and exact artifacts.

## 1.2.0 - 2026-10-17

- Synchronized the module contract, version metadata, and bilingual guidance with the current stable release.

## 1.1.0 - 2026-10-15

- Synchronized the module contract, version metadata, and bilingual guidance with the current stable release.

## Unreleased — 1.1 development

- Added the public host-owned MCP authentication session, temporary authorization handler, optional secure TokenStore, and Runtime borrowing without Child inheritance.

- Added active-Run ChatSession steering/follow-up guidance, stable retry identities, and separate control versus input receipts.
- Documented commit-before-delivery, explicit discard, cold recovery, and unchanged permission, Session, and original-input boundaries.
- Registered the control binding, native Driver, input identity, and real Runtime regression paths.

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

## 0.3.1 - 2026-08-21

- Synchronized the module contract, bilingual guidance, examples, and release metadata with the current release candidate.

## 0.3.0 - 2026-08-13

- Synchronized the module contract, bilingual guidance, examples, and release metadata with the current release candidate.

## 0.3.0-rc.2 - 2026-08-12

- Synchronized the module contract, bilingual guidance, examples, and release metadata with the current release candidate.

## 0.3.0-rc.1 - 2026-08-12

- Synchronized this module contract with the repository release candidate.
- Added no module-specific product behavior during the Batch 6 release-candidate closure.

## 0.3.0-beta.2 - 2026-08-11

- Exported the common `RunSnapshot`, lifecycle-extension, and lightweight-experiment contracts from the single SDK facade.
- Added pure-JSON snapshot guidance for cross-process and cross-language consumers.

## 0.2.0-rc.1 - 2026-08-09

- Runtime and ChatSession now expose every normal terminal state through RunResult instead of mixing returns and exceptions.
- TypeScript custom tools now require structured effect declarations.
- Exported public Loop configuration and phase types, with state-order, pause-resume, and effect-receipt parity across all entry paths.

## 0.1.0-alpha.2 - 2026-08-08

- Established the implementation, tests, bilingual documentation, SOP, guide, reusable Skill, examples, and module manifest for TypeScript SDK.
