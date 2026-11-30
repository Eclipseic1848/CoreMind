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

- Preserved release failure evidence and public reinstall checks, separated Candidate and final Runtime digests, and bound strict Provider evidence into the release bundle.

## 0.7.0 - 2026-08-29

- Added restart-safe registry publishing, tag/main/CI identity checks, and automated Windows/Linux real-pseudoterminal evidence.

## 0.3.2 - 2026-08-26

- Added restart-safe registry publishing, tag/main/CI identity checks, and automated Windows/Linux real-pseudoterminal evidence.
- Split fast PR/main engineering feedback from nightly/manual candidate qualification, with explicit live-provider authorization, commit-bound evidence artifacts, and publication checks for both gates.

## 0.3.1 - 2026-08-21

- Split ordinary feature-branch CI from strict release certification: development checks may explicitly defer only the current Runtime's provider evidence, while release candidates, tags, bundles, and publication retain exact version and Runtime SHA-256 binding.

## 0.3.0 - 2026-08-13

- Added an immutable `0.2.0-rc.1` reference baseline for the Release Tag target and Manifest digest, eight public type surfaces, Config/Protocol schemas, dependency versions, P01-P20, platform behavior, coding-evaluation conditions, coverage floors, and release artifact hashes.
- Added `baseline:check` to Windows/Linux CI and required an explicit reason for any deliberate baseline update.
- Recorded live external coding comparison as `not-run` until model cost, privacy, and sample-code egress receive separate approval.
- Added deterministic long-stream TUI coverage without changing product runtime behavior.

## 0.3.0-rc.2 - 2026-08-12

- Added restart-safe registry publishing, tag/main/CI identity checks, and automated Windows/Linux real-pseudoterminal evidence.

## 0.3.0-rc.1 - 2026-08-12

- Synchronized this module contract with the repository release candidate.
- Added no module-specific product behavior during the Batch 6 release-candidate closure.

## 0.2.0-rc.1 - 2026-08-09

- Added Release Please draft-PR preparation, synchronized npm/Python version tooling, and immutable same-tag artifact identity checks.
- Added a P01-P20 RC matrix with test-evidence anchors and version/commit-bound Windows/Linux TTY evidence.
- Added repository-wide Markdown auditing, trusted npm/PyPI publishing, one-build artifact reuse, SHA-256 manifests, and GitHub build attestations.
- Pinned all external Actions to verified full commit SHAs, added weekly Dependabot maintenance, and required checksum verification in every artifact-consuming job.
- Replaced a yanked Python build-tool release with verified `build==1.5.0` and added workflow contracts that reject the withdrawn version.
- Aligned static-analysis scope with the existing `.scratch` Git boundary so isolated release-tool environments cannot contaminate repository lint results.
- Tightened the Linux coverage floor to the target-platform CI measurement and required the generic fallback to equal the per-metric minimum of the Windows and Linux floors.
- Added explicit project-local Harness limits for long-running Runtime and CLI subprocess tests so Vitest multi-project mode cannot fall back to five seconds under Windows load; product runtime budgets remain unchanged.
- Kept post-release local HTML handbooks outside the RC source boundary while retaining all runtime, SDK, CLI, module, example, and contribution assets required by users.

### Packaging and cross-platform validation

- Added npm artifact allowlists, publint and type-resolution checks, and a clean tarball installation test for every public workspace.
- Added Python wheel content, Twine, clean virtual-environment installation, public-version parity, and bundled Worker startup gates.
- Added a temporary-index source ZIP gate that rejects internal/runtime artifacts and verifies clean installation, build, module contracts, docs contracts, and CLI startup without changing the real Git index.
- Added three-run Windows/Linux stability CI, measured coverage floors that cannot decrease, and workflow contracts for release-triggered documentation deployment.

## 0.1.0-alpha.2 - 2026-08-08

- Established the implementation, tests, bilingual documentation, SOP, guide, reusable Skill, examples, and module manifest for Source and Community Contribution.
