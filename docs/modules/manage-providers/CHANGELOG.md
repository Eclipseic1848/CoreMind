# Changelog

## 2.4.0 - 2026-11-30

- Synchronized the module contract, version metadata, and bilingual guidance with the current stable release.

## 2.3.0 - 2026-11-29

- Synchronized the module contract, version metadata, and bilingual guidance with the current stable release.

## 2.2.0 - 2026-11-27

- Synchronized the module contract, version metadata, and bilingual guidance with the current stable release.

## 2.1.0 - 2026-11-25

- Synchronized the module contract, version metadata, and bilingual guidance with the current stable release.

## 2.0.0

- Support the explicit Qwen chat-template thinking format on custom endpoints. Keep the top-level format and existing output limits, and reject unrecognized explicit thinking formats.

## 1.4.0 - 2026-11-02

- Add a CNY reservation ledger for fixed `deepseek` / `deepseek-flash` certification via `DEEPSEEK_API_KEY`, covering parent, child, failed and cancelled requests before dispatch; retain the separate USD estimate gate, live authentication checks and new candidate-bound approval requirement.
- Use `max_tokens` for built-in Beijing `qwen-plus` and reselect the output-limit field when named Agents switch models, preserving other custom endpoints.
- Require an operator-confirmed free-quota-only billing boundary for Alibaba certification, defaulting to rejection; retain candidate binding, budgets, zero retries and timeouts. Account confirmation does not establish live certification.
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

- Required strict Provider evidence for `0.7.1` and bound its version, commit, Runtime build, bundled Worker, and final npm package into the release bundle.

## 0.7.0 - 2026-08-29

- Made injected environments authoritative, added explicit CLI provider selection, and bound certification to a source commit and Runtime artifact digest.

## 0.3.2 - 2026-08-26

- Made injected environments authoritative, added explicit CLI provider selection, and bound certification to a source commit and Runtime artifact digest.

## 0.3.1 - 2026-08-21

- Made injected environments authoritative, added explicit CLI provider selection, and bound certification to a source commit and Runtime artifact digest.

## 0.3.0 - 2026-08-13

- Made injected environments authoritative, added explicit CLI provider selection, and bound certification to a source commit and Runtime artifact digest.

## 0.3.0-rc.2 - 2026-08-12

- Made injected environments authoritative, added explicit CLI provider selection, and bound certification to a source commit and Runtime artifact digest.

## 0.3.0-rc.1 - 2026-08-12

- Synchronized this module contract with the repository release candidate.
- Added no module-specific product behavior during the Batch 6 release-candidate closure.

## 0.3.0-beta.2 - 2026-08-11

- Expanded live certification to seven checks by adding abort and long-context evidence.
- Changed matrix generation so older incomplete evidence remains auditable but is downgraded to configurable and unverified.

## 0.2.0-rc.1 - 2026-08-09

- Promoted the synchronized module contract and documentation maturity to release candidate.
- Aligned the live certification harness and generated matrix with the public SOP by requiring three context-preserving turns and version-bound complete evidence; recertified `alibaba-model-studio/qwen-plus` against `0.2.0-rc.1`.

## 0.1.0-alpha.2 - 2026-08-08

- Established the implementation, tests, bilingual documentation, SOP, guide, reusable Skill, examples, and module manifest for Providers and Models.
