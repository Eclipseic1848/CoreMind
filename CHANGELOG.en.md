# CoreMind Changelog

This file records user-facing changes. Historical release records remain unchanged.

[简体中文](CHANGELOG.md)

## 2.4.0

[Upgrade from 2.2 to 2.4](docs/migrations/2.2-to-2.4.en.md) · [Release notes](docs/release/notes/v2.4.0.md) · [Historical evaluation baseline](examples/modules/evaluate-agents/TASK-AUDIT-20261130.zh-CN.md)

This release includes the 2.3.0 source changes, which had no separate public release. The CLI and both SDKs share version 2.4.0. The standalone knowledge, memory and ontology services are version 0.1.2.

- **Execution and recovery.** Workflows return the final step text and support multilingual output references and nested validation. Invalid durable task phase tables return `task_definition_invalid` when the host opens a session. Python chat follows the project default Agent and accepts an explicit selection. Session compaction retains confirmed tool history and file changes.
- **Evaluation evidence.** Checks cover full order amounts, explicit missing-order results, research attribution and required case categories. Coding receipts retain allowlisted consistency details. History counts distinguish readable files from structurally valid run outcomes.
- **Business acceptance.** A host checks reproducible sorting outcomes. Contract review tasks deliver the grading policy directly to the reviewer and record risk and human review separately. Fixture results and independent acceptance results remain visible.

## 2.3.0

[2.2 to 2.3 migration](docs/migrations/2.2-to-2.3.en.md) · [Release notes](docs/release/notes/v2.3.0.md) · [Task evaluation report](examples/modules/evaluate-agents/TASK-AUDIT-20261128.zh-CN.md)

- Fix tool history, file operation summaries and command output archiving during session recovery. Reject incomplete compaction summaries and record a denial when a host approval callback throws.
- Allow workflow steps to reference multilingual output names and validate Agent references in nested steps during configuration loading. Invalid durable task phase results return `task_checkpoint_invalid` and preserve the previous checkpoint.
- Preserve the selected model provider when retrying CLI scaffolding. Full-screen chat exits on Ctrl+C or end of input. Both Python chat clients use the project default unless an Agent is specified. Cancelling async startup reaps the Worker.
- Move the standalone knowledge, Hindsight memory and ontology packages to 0.1.2. Knowledge isolates caller-owned data and clears obsolete index batches, memory interleaves results across banks, and ontology validates a single record against its candidate subject.
- Update order and research graders and detect missing types or duplicate inputs in generalization evaluation. Public evaluations default to the official DeepSeek service. Original scores retain their criteria. Separate additions include calibrated business tasks, knowledge short-answer semantics and an inventory repair task. Redacted Loop receipts record repeated candidates, exhausted budgets and paired verdicts on identical candidates.
- Verify the integrity of all npm artifacts before uploading and bind candidate qualification to the frozen commit and Runtime digest.

## 2.2.0

[GitHub Release](https://github.com/Eclipseic1848/CoreMind/releases/tag/v2.2.0) · [2.1 to 2.2 migration](docs/migrations/2.1-to-2.2.en.md) · [Strict qualification](https://github.com/Eclipseic1848/CoreMind/actions/runs/45939479096) · [Public reinstall](https://github.com/Eclipseic1848/CoreMind/actions/runs/45952019764)

- Correct workflow and Loop conditions and switch matching, and report failed durable task schema rules.
- Add reproducible generalization evaluation with distinct engineering fixture and live DeepSeek Flash results. Clarify the existing business examples' output contracts.
- Improve Python Worker shutdown diagnostics, tool approval and registration recovery, CLI scaffolding, and JSON evaluation output.
- Improve knowledge lookup and check every Python artifact before registry uploads. See the [release notes](docs/release/notes/v2.2.0.md).

## 2.1.0

[GitHub Release](https://github.com/Eclipseic1848/CoreMind/releases/tag/v2.1.0) · [2.0 to 2.1 migration](docs/migrations/2.0-to-2.1.en.md) · [Release build](https://github.com/Eclipseic1848/CoreMind/actions/runs/45754986085) · [Public reinstall](https://github.com/Eclipseic1848/CoreMind/issues/427)

- Generate a minimal configuration in your project with `coremind create . --runtime-only`, then select capabilities as needed.
- Knowledge, Hindsight memory, and ontology ship as separate 0.1.0 components. Install a Skill from a pinned commit and register or remove each application tool independently.
- The CLI lists configurable Providers and links to the online certification matrix. Check the evidence for the version and artifact you use.
- Refresh the README, contribution and security instructions, capability guides, implementation SOPs, developer Skills, and minimal examples.
- Include the complete MIT license and copyright notice in the npm packages and Python wheels.

## 2.0.0

Released on 2026-11-25 (UTC). [Frozen commit](https://github.com/Eclipseic1848/CoreMind/commit/ea4f637dc3c6380e621ac401b29f650616af92ed) · [Release build](https://github.com/Eclipseic1848/CoreMind/actions/runs/45558309010) · [Public reinstall](https://github.com/Eclipseic1848/CoreMind/issues/404#issuecomment-7154981484) · [Release tracking](https://github.com/Eclipseic1848/CoreMind/issues/404)

Application teams can create a project from the `document-assistant` template and supply their own documents, identity bindings, Skills and optional ontology. YAML/CLI, TypeScript and both Python clients use one Node Runtime.

- **Knowledge.** Docling/RapidOCR parse sources and BGE-M3 with Qdrant retrieves Chinese text. Results identify the file, version and location. Retrieval and citation lookup return a Markdown table row with its header text and line number from the same file version so readers can verify which column each value belongs to. The host can import idempotently, withdraw a version and rebuild the index from source. Retrieval and citation lookup enforce reader scope. A failed index build preserves the previous usable state. [Table citation fix #411](https://github.com/Eclipseic1848/CoreMind/issues/411)
- **Long-term memory.** The host binds readers and administrators to Hindsight banks. Recall includes ownership, version and provenance. The host controls writes, corrections, forgetting and confirmation of experience candidates. Forgetting receipts govern cleanup after restoring an older backup.
- **Skills.** Generate editable drafts from a task description. Use standard `SKILL.md`, declare resources and authorize access. Install a pinned upstream commit and freeze resource digests. Existing v1 snapshots retain their original recovery behavior. Reading a script and executing it require separate authority. The document assistant follows the request to summarize one document or compare two versions. When searches return the same source and location, it stops repeating them, states the scope and saves the summary.
- **Tools.** Local handlers, stdio MCP and Streamable HTTP MCP share argument, cancellation and receipt semantics. Playwright MCP is an optional interactive browser. Reconcile an unknown write against its original request and receipt.
- **Optional ontology.** Applications supply RDF models, mappings, SHACL Core constraints and action rules. RDFLib and pySHACL report constraint locations, model identity and action preconditions. Execution requires separate host authorization and verification of the actual result.
- **Multiple tools in one turn.** A batch that includes an exclusive or serial tool executes in order. A parallel-eligible batch remains concurrent. The Runtime continues to enforce approval, budgets, persistence and workspace leases.
- **Qwen-compatible endpoints.** A custom Provider can select `qwen-chat-template` to send the thinking switch in `chat_template_kwargs.enable_thinking`. Existing `qwen` configurations keep the top-level switch. Invalid explicit formats fail configuration validation. The Agent's output budget still applies.
- **Delivery.** The construction guide maps the twenty items in capability domains 04–08. The document assistant includes a Skill, bilingual guidance and examples for all four entry points. P0 updated dependencies and removed expired audit exceptions. Windows and Linux passed stability, coverage and real PTY checks. The strict candidate passed all seven document-assistant cases on the first run across two synthetic projects and two separate identities. [Platform and Provider qualification](https://github.com/Eclipseic1848/CoreMind/issues/403) · [Seven-case results](https://github.com/Eclipseic1848/CoreMind/issues/403#issuecomment-7153443452)

On 2026-11-24 the document assistant passed seven distinct cases in a Windows development workspace with two small synthetic corpora, separate project readers and two personal Hindsight banks. The CLI compared two versions. TypeScript summarized a draft and checked its publication preconditions. Synchronous Python checked the second project's documents and preference. Asynchronous Python checked a correction and withdrawal. Three independent ChatSessions checked an unset preference, a confirmed table preference and a correction to a list. Qwen3.8-27B used the knowledge, memory and optional ontology services. The record includes failed attempts and reruns. Each logical case counts once. [Procedure and scope](https://github.com/Eclipseic1848/CoreMind/blob/d87a160a1f437b656043f1b977248dba09482cbc/examples/modules/manage-ontology/LIVE-COMPOSITION.en.md) · [Individual runs and summaries](https://github.com/Eclipseic1848/CoreMind/blob/d87a160a1f437b656043f1b977248dba09482cbc/examples/modules/manage-ontology/live-composition-results.json)

DeepSeek `deepseek-flash` passed 12 certification checks with zero retries. This run had a 30-minute limit, a CNY 10 ceiling and a USD 0.50 SDK estimate cap. The SDK recorded 39,833 tokens and estimated USD 0.012180252. The CNY ledger settled 0.088264 and retained reservations of 6.316032. [Certification job](https://github.com/Eclipseic1848/CoreMind/actions/runs/45540568139/job/139014137383)

[Migration from 1.4](docs/migrations/1.4-to-2.0.en.md) · [Release notes](docs/release/notes/v2.0.0.md)

## 1.4.0

This section records the `1.4.0` release line. Source and preparation do not establish public delivery; actual availability depends on same-version Release/registry records and qualification for the final commit and exact artifacts. Version 1.4.0 includes the unreleased 1.3.0 fixes plus durable tasks, session trees and cross-language capabilities; 1.3.0 will not be released separately. Users on 1.2.0 should follow the [migration guide](docs/migrations/1.2-to-1.4.en.md). See the fixed [release notes](docs/release/notes/v1.4.0.md).

### Security and Dependencies

- **Strict Linux sandbox startup:** Bubblewrap directly launches a trusted PID 1, avoiding denied nested user-namespace setup on Ubuntu 26.04. File isolation, zero capabilities, network isolation and the existing seccomp filter remain, with further user namespaces disabled. Bubblewrap must support `--disable-userns` and `--as-pid-1`; missing prerequisites fail closed. ([#380](https://github.com/Eclipseic1848/CoreMind/issues/380))
- **Framework-state protection:** unified authorization protects framework-managed persistent state by canonical target. Ordinary business tools cannot bypass it through `ask`, `assisted`, `full`, or an explicit allow. Ordinary tool writes to existing multiply hard-linked files are also rejected; legitimate business files and host maintenance interfaces retain their roles. This is path protection, not an OS sandbox for arbitrary host code. ([#324](https://github.com/Eclipseic1848/CoreMind/issues/324))
- **Development/build dependencies:** pin Vite in the Vitest test chain to `8.2.4` and override Vite to `6.4.5` only within the VitePress `1.6.4` subtree to fix editor-launch vulnerabilities. No prerelease documentation framework or new risk exception is introduced. The change is limited to development/documentation build dependencies and does not change Runtime permissions or sandbox boundaries. ([#350](https://github.com/Eclipseic1848/CoreMind/issues/350))
- **Test-dependency security fixes:** upgrade `vitest` and `@vitest/coverage-v8` together to `4.1.12`, bringing the `@vitest/mocker` manual-mock code-generation escaping and Windows redirect-path normalization patches into the test chain ([GHSA-qxg6-89mg-rqv8](https://github.com/vitest-dev/vitest/security/advisories/GHSA-qxg6-89mg-rqv8), [GHSA-xp26-3454-mjgp](https://github.com/vitest-dev/vitest/security/advisories/GHSA-xp26-3454-mjgp)). The change is limited to development/test dependencies, does not change Runtime permissions or sandbox boundaries, and adds no risk exception. ([#355](https://github.com/Eclipseic1848/CoreMind/issues/355))

- **Production and build dependency hardening.** Update fast-uri to 3.1.9, Zod to 4.6.6 and node-forge to 1.4.2 in the pinned Linux backend build source, and Vite to 6.4.5 in the documentation chain. ([#359](https://github.com/Eclipseic1848/CoreMind/issues/359))
- **Underlying runtime 1.5.0 migration.** Lock all eight family members to one version, including the new tool argument validation package. Use the official transitive versions Undici 8.12.3 and minimatch 11.0.3, and align CoreMind network tools' Undici version. These transitive versions fall outside all nine advisory ranges recorded in #359, so the corresponding risk acceptances are removed. Separate development dependency risks retain their audit scope and original 2026-11-14 expiry. See the [security policy](SECURITY.en.md). ([#379](https://github.com/Eclipseic1848/CoreMind/issues/379))

### Improvements

- **Atomic task commits:** internal `TaskCommitSession` commits checkpoints, typed documents and text entries as one durable fact. Revisions, content-bound commit IDs, schema identity and a single writer support safe reopen and crash recovery. Legacy Session/Run/Workspace data stays unchanged; atomicity does not extend to external business effects. ([#362](https://github.com/Eclipseic1848/CoreMind/issues/362))
- **Durable task phases and migration:** public `TaskSession` adds start/query/resume/cancel, phase checkpoints and explicit state migration. Models and tools reuse the existing Runtime/Run/ChildRun, permissions, budgets and cancellation. Reopening continues from a committed phase; unresolved Runs require human reconciliation and terminal tasks do not run again. ([#363](https://github.com/Eclipseic1848/CoreMind/issues/363))
- **Durable waits and idempotent wakeups:** atomically persist the next phase, checkpoint and absolute deadline. Reopening recomputes waiting through nextWake; persistent sleepId/wakeId bindings constrain duplicate or stale notifications. Hosts own process startup, alarms and explicit resumption; no background scheduler or longer timeout is introduced. ([#364](https://github.com/Eclipseic1848/CoreMind/issues/364))
- **Keyed calls and result reuse:** `runCalls`, `executeTool` and call queries bind results to the parent task, phase, version and stable key and recover them from original Run/task facts. Argument, capability or call-order divergence is rejected and audited. Unknown effects retain the original recovery gate; all keys share existing permissions, budgets, cancellation and ChildRun limits. ([#365](https://github.com/Eclipseic1848/CoreMind/issues/365))
- **Public session trees and branches:** `ChatSession` adds tree inspection, named branches, durable selection and message-node forks. Continued chat reads the selected history under existing writer ownership and active-Run restrictions. Forks create a new session and source link without copying Run/control/authorization identities. ([#366](https://github.com/Eclipseic1848/CoreMind/issues/366))
- **Cross-language tasks and sessions:** Protocol v2 adds negotiated capabilities and identity-bound DTOs. TypeScript and sync/async Python use one Node Worker for host-registered tasks and session navigation. The default Worker exposes no unregistered tasks; RPC transports no source code, module paths or credentials. Tool permissions and project-code trust remain separate, and actual trust controls enter task authority identity. Existing top-level error classification, task subcodes, v1 behavior and timeouts remain. ([#367](https://github.com/Eclipseic1848/CoreMind/issues/367))

### Bug Fixes

#### Runtime and Workflow

- **Alibaba output-parameter compatibility:** built-in Beijing `qwen-plus` uses `max_tokens`. Named Agents reselect the limit field when switching models, preventing incompatible parameter inheritance; other custom endpoints retain their behavior. The fix does not establish live certification. ([#381](https://github.com/Eclipseic1848/CoreMind/issues/381))
- **Session path recovery:** reopen and fork existing v4 sessions through Windows long/short paths or directory links to the same physical workspace. Directory and internal/public-file identity checks retain original storage and metadata.cwd without entering v3 migration or moving or rewriting history. Different physical directories and copied files remain rejected. ([#367](https://github.com/Eclipseic1848/CoreMind/issues/367))
- **Retry status-code boundaries:** digits such as `503` or `524` inside request IDs or longer numbers no longer misclassify unknown Provider errors as transient. Loop preserves the original error and redacted audit and pauses for human review. Standalone status codes, other transient reasons, quota exclusions, and existing retry budgets retain their behavior. ([#360](https://github.com/Eclipseic1848/CoreMind/issues/360))

- **Parallel termination and admission:** the first failure or pause in an ordinary `parallel` substep cancels its siblings and waits for settlement while preserving the first error. No new model calls are admitted after the Run ends. Started operations retain receipts; cancellation is not rollback. All-success results still aggregate in declaration order. ([#325](https://github.com/Eclipseic1848/CoreMind/issues/325))
- **Step-output boundaries:** Workflow `prompt`/`call` retains the same Session history as model context, while step output, `saveAs`, subsequent interpolation, and transcript contain only assistant text newly produced by that step, without repeating earlier replies. ([#327](https://github.com/Eclipseic1848/CoreMind/issues/327))
- **V2 startup-error identity:** Runtime initialization failures after Run acceptance persist the shared classification's stable code, corresponding outcome status, and safe message for `query`/`events`, rather than replacing every failure with `agent_failed`. Unknown exceptions pause as `unclassified_error` and require human audit, without exposing credentials or raw stacks or establishing that direct resume is safe. ([#329](https://github.com/Eclipseic1848/CoreMind/issues/329))
- **Lease durability overhead:** for an unmodified built-in `FileRunStore`, avoid redundant global flushes after critical lease Facts, reducing redundant synchronous I/O on the MCP critical path with slow disks. Still await the critical acknowledgement and block on failure; retain the safety barrier before lease release. Custom Stores, subclasses, and instances with overridden `commit` or `barrier` retain their existing barrier behavior. ([#352](https://github.com/Eclipseic1848/CoreMind/issues/352))

#### Python tool bridge

- **Deferred parameter annotations:** v1 `@client.tool` automatic schemas resolve future/string annotations for `int`, `str`, `bool`, and existing supported containers. Unresolvable forward references explicitly require `parameters`. Existing Node conversion still precedes validation; arguments that remain invalid are rejected before callable execution. Explicit schemas remain compatible without expanding complex typing support. ([#326](https://github.com/Eclipseic1848/CoreMind/issues/326))

#### Evaluation

- **Diff grader:** `preserveExisting: false` only disables protection of existing dirty content. `allowedPaths`, `forbiddenPaths`, `requiredPaths`, and `maxChangedFiles` still use baseline-to-final status or content differences. Dirty files with unchanged status and content do not count; deleting a file untracked at baseline does. Existing stage/unstage counting and default `true` protection remain unchanged. ([#328](https://github.com/Eclipseic1848/CoreMind/issues/328))

#### Web tools

- **Response-body settlement:** on non-2xx responses or body-read failures, `web-fetch`/`web-search` await body cancellation/release cleanup attempts before settling local network activity. Cleanup failures preserve the original HTTP/read error. Success, cancellation, permissions, network policy, and the existing `web-fetch` 2 MiB body limit remain unchanged. ([#330](https://github.com/Eclipseic1848/CoreMind/issues/330))

#### CLI

- **Explicit readline exit:** `/exit` and `!exit` match the TUI by requesting active-Run cancellation before waiting for cleanup. Ordinary piped EOF still lets an already-started response finish naturally. Existing idle-exit, approval-wait, and MCP-login-wait behavior remains; cancellation does not roll back started tool effects. ([#331](https://github.com/Eclipseic1848/CoreMind/issues/331))
- **Doctor credential policy:** configured diagnostics reuse the selected Provider's existing checks. Legitimate anonymous/Header-only custom endpoints require no unrelated API key; explicit missing credentials still fail, and built-in authentication requirements are not relaxed. General diagnostics without a config remain. Checks neither load project scripts nor send Provider requests; passing does not prove credential validity, connectivity, or certification. ([#332](https://github.com/Eclipseic1848/CoreMind/issues/332))

#### Engineering checks

- **DeepSeek CNY certification budget:** fix `deepseek-flash`, disable thinking and cap each output at 1,024 tokens. Reserve the full request bound at peak CNY prices before dispatch in one ledger shared by parent, child, failed and cancelled calls; release unused reserves only after a complete, trustworthy terminal response. Require an explicitly approved CNY cap while retaining the USD estimate gate, zero retries, timeouts and live authentication checks. This does not establish live certification. ([#385](https://github.com/Eclipseic1848/CoreMind/issues/385))
- **Alibaba certification billing boundary:** live certification requires a confirmation that defaults to rejection. The operator must verify valid Beijing `qwen-plus` free quota and an effective stop-on-exhaustion control; evidence records a fixed billing-control declaration. Zero rates do not establish zero charges, and the declaration does not replace account verification. Existing budgets, zero retries, candidate identity and all timeouts remain. ([#381](https://github.com/Eclipseic1848/CoreMind/issues/381))
- **CI failure propagation:** split multi-command Windows engineering steps so later success cannot mask earlier failures, including Python SDK tests. Preserve commands, ordering, acceptance and timeouts, with a real PowerShell exit-code counterexample. ([#376](https://github.com/Eclipseic1848/CoreMind/issues/376))
- **Coding Kernel interpreter identity:** prefer the absolute Python path from setup-python's pythonLocation over a bare command resolved through PATH. Preserve the fallback when it is unset, the original 30-second limit, exit codes and error classification. ([#357](https://github.com/Eclipseic1848/CoreMind/pull/357))
- **Cancellation-race boundaries:** the acceptance fixture validates cleanup events against the actual cancellation-admission boundary and pending Call/Turn identities, correcting false failures based on scenario labels while checking genuinely late admitted activity. Add a gated approval-cancellation regression, strict negative cases, and a fixed-seed gate on both platforms. Retain all 1,000 seeds, original timeouts, and every invariant; production cancellation and permission rules remain unchanged. ([#348](https://github.com/Eclipseic1848/CoreMind/issues/348))

### Documentation and Release Engineering

- **Security-policy version status.** Bilingual SECURITY tables link to the latest official Release and document shipped versions and hardening, private disclosure, and security boundaries. They distinguish historical underlying dependency risk acceptance from the current development dependency audit scope. ([#333](https://github.com/Eclipseic1848/CoreMind/issues/333), [#359](https://github.com/Eclipseic1848/CoreMind/issues/359), [#379](https://github.com/Eclipseic1848/CoreMind/issues/379))
- **Synchronized 1.4.0 delivery materials:** include the earlier 1.3.0 release preparation, installation/navigation updates and Worker generation, and synchronize the root, eight npm packages, Python, exact internal dependencies, lockfile, modules and TTY templates to 1.4.0. Align bilingual READMEs, design/guides/SOP/Skills, examples, the 1.2→1.4 migration, roadmap and documentation site. Fixed release notes include the complete changelog. Version 1.3.0 is not released separately; historical documents and evidence remain. ([#334](https://github.com/Eclipseic1848/CoreMind/issues/334), [#346](https://github.com/Eclipseic1848/CoreMind/issues/346), [#358](https://github.com/Eclipseic1848/CoreMind/pull/358), [#368](https://github.com/Eclipseic1848/CoreMind/issues/368))
- **Operational materials:** task commits, phases, waits, keyed calls, session trees and cross-language entry points include bilingual guidance, module contracts, SOP/Skills, runnable offline examples and real-process recovery regressions. Engineering checks do not replace final Provider or publication qualification. ([#362](https://github.com/Eclipseic1848/CoreMind/issues/362), [#363](https://github.com/Eclipseic1848/CoreMind/issues/363), [#364](https://github.com/Eclipseic1848/CoreMind/issues/364), [#365](https://github.com/Eclipseic1848/CoreMind/issues/365), [#366](https://github.com/Eclipseic1848/CoreMind/issues/366), [#367](https://github.com/Eclipseic1848/CoreMind/issues/367))

### Compatibility and Publication Boundaries

Retain Config v2/v3, Protocol v1/v2 and one Node Runtime. New task/session DTOs and capabilities require the SDK and bundled Worker to upgrade together and match the new v2 schema fingerprint. The default Worker accepts no arbitrary executable task; host-code trust is neither a sandbox nor tool authorization. Existing calls remain compatible with optional ToolPolicy protectedPaths and optional authorization identity signal?: AbortSignal.

Legacy Session/Run/Workspace records are not migrated wholesale. New task facts and session-selection entries belong to the new SDK; older SDKs must not take them over. Before rollback, stop every writer and restore pre-upgrade programs, SDKs, Worker and complete state backups. Unknown external effects cannot be replayed unconditionally. External exactly-once, automatic effect rollback and distributed locking/scheduling are not promised. See the [1.2→1.4 migration guide](docs/migrations/1.2-to-1.4.en.md).

Formal publication still requires strict Provider, both-platform engineering/stability/coverage/real PTY and public download/reinstall evidence bound to final main, this version, Runtime/Worker and exact artifacts. Older certifications, historical exceptions, individual engineering runs and documentation synchronization do not qualify this release. Actual availability is determined by same-version Release/registry records and final qualification evidence.

## 1.3.0

This section records `1.3.0` release preparation and the ten accepted, merged fixes in #324–#333; it does not establish public publication. See the [fixed bilingual release notes](docs/release/notes/v1.3.0.md) and [1.2→1.3 migration guide](docs/migrations/1.2-to-1.3.en.md).

### Security Fixes

- **Framework-state protection:** unified authorization protects framework-managed persistent state by canonical target. Ordinary business tools cannot bypass it through `ask`, `assisted`, `full`, or an explicit allow. Ordinary tool writes to existing multiply hard-linked files are also rejected; legitimate business files and host maintenance interfaces retain their roles. This is path protection, not an OS sandbox for arbitrary host code. ([#324](https://github.com/Eclipseic1848/CoreMind/issues/324))
- **Development/build dependencies:** pin Vite in the Vitest test chain to `8.2.4` and override Vite to `6.4.4` only within the VitePress `1.6.4` subtree to fix editor-launch vulnerabilities. No prerelease documentation framework or new risk exception is introduced. The change is limited to development/documentation build dependencies and does not change Runtime permissions or sandbox boundaries. ([#350](https://github.com/Eclipseic1848/CoreMind/issues/350))
- **Test-dependency security fixes:** upgrade `vitest` and `@vitest/coverage-v8` together to `4.1.12`, bringing the `@vitest/mocker` manual-mock code-generation escaping and Windows redirect-path normalization patches into the test chain ([GHSA-qxg6-89mg-rqv8](https://github.com/vitest-dev/vitest/security/advisories/GHSA-qxg6-89mg-rqv8), [GHSA-xp26-3454-mjgp](https://github.com/vitest-dev/vitest/security/advisories/GHSA-xp26-3454-mjgp)). The change is limited to development/test dependencies, does not change Runtime permissions or sandbox boundaries, and adds no risk exception. ([#355](https://github.com/Eclipseic1848/CoreMind/issues/355))

### Bug Fixes

#### Runtime and Workflow

- **Retry status-code boundaries:** digits such as `503` or `524` inside request IDs or longer numbers no longer misclassify unknown Provider errors as transient. Loop preserves the original error and redacted audit and pauses for human review. Standalone status codes, other transient reasons, quota exclusions, and existing retry budgets retain their behavior. ([#360](https://github.com/Eclipseic1848/CoreMind/issues/360))

- **Parallel termination and admission:** the first failure or pause in an ordinary `parallel` substep cancels its siblings and waits for settlement while preserving the first error. No new model calls are admitted after the Run ends. Started operations retain receipts; cancellation is not rollback. All-success results still aggregate in declaration order. ([#325](https://github.com/Eclipseic1848/CoreMind/issues/325))
- **Step-output boundaries:** Workflow `prompt`/`call` retains the same Session history as model context, while step output, `saveAs`, subsequent interpolation, and transcript contain only assistant text newly produced by that step, without repeating earlier replies. ([#327](https://github.com/Eclipseic1848/CoreMind/issues/327))
- **V2 startup-error identity:** Runtime initialization failures after Run acceptance persist the shared classification's stable code, corresponding outcome status, and safe message for `query`/`events`, rather than replacing every failure with `agent_failed`. Unknown exceptions pause as `unclassified_error` and require human audit, without exposing credentials or raw stacks or establishing that direct resume is safe. ([#329](https://github.com/Eclipseic1848/CoreMind/issues/329))
- **Lease durability overhead:** for an unmodified built-in `FileRunStore`, avoid redundant global flushes after critical lease Facts, reducing redundant synchronous I/O on the MCP critical path with slow disks. Still await the critical acknowledgement and block on failure; retain the safety barrier before lease release. Custom Stores, subclasses, and instances with overridden `commit` or `barrier` retain their existing barrier behavior. ([#352](https://github.com/Eclipseic1848/CoreMind/issues/352))

#### Python tool bridge

- **Deferred parameter annotations:** v1 `@client.tool` automatic schemas resolve future/string annotations for `int`, `str`, `bool`, and existing supported containers. Unresolvable forward references explicitly require `parameters`. Existing Node conversion still precedes validation; arguments that remain invalid are rejected before callable execution. Explicit schemas remain compatible without expanding complex typing support. ([#326](https://github.com/Eclipseic1848/CoreMind/issues/326))

#### Evaluation

- **Diff grader:** `preserveExisting: false` only disables protection of existing dirty content. `allowedPaths`, `forbiddenPaths`, `requiredPaths`, and `maxChangedFiles` still use baseline-to-final status or content differences. Dirty files with unchanged status and content do not count; deleting a file untracked at baseline does. Existing stage/unstage counting and default `true` protection remain unchanged. ([#328](https://github.com/Eclipseic1848/CoreMind/issues/328))

#### Web tools

- **Response-body settlement:** on non-2xx responses or body-read failures, `web-fetch`/`web-search` await body cancellation/release cleanup attempts before settling local network activity. Cleanup failures preserve the original HTTP/read error. Success, cancellation, permissions, network policy, and the existing `web-fetch` 2 MiB body limit remain unchanged. ([#330](https://github.com/Eclipseic1848/CoreMind/issues/330))

#### CLI

- **Explicit readline exit:** `/exit` and `!exit` match the TUI by requesting active-Run cancellation before waiting for cleanup. Ordinary piped EOF still lets an already-started response finish naturally. Existing idle-exit, approval-wait, and MCP-login-wait behavior remains; cancellation does not roll back started tool effects. ([#331](https://github.com/Eclipseic1848/CoreMind/issues/331))
- **Doctor credential policy:** configured diagnostics reuse the selected Provider's existing checks. Legitimate anonymous/Header-only custom endpoints require no unrelated API key; explicit missing credentials still fail, and built-in authentication requirements are not relaxed. General diagnostics without a config remain. Checks neither load project scripts nor send Provider requests; passing does not prove credential validity, connectivity, or certification. ([#332](https://github.com/Eclipseic1848/CoreMind/issues/332))

#### Engineering checks

- **Cancellation-race boundaries:** the acceptance fixture validates cleanup events against the actual cancellation-admission boundary and pending Call/Turn identities, correcting false failures based on scenario labels while checking genuinely late admitted activity. Add a gated approval-cancellation regression, strict negative cases, and a fixed-seed gate on both platforms. Retain all 1,000 seeds, original timeouts, and every invariant; production cancellation and permission rules remain unchanged. ([#348](https://github.com/Eclipseic1848/CoreMind/issues/348))

### Documentation

- **Security-policy version status:** bilingual SECURITY tables link to the latest official Release and identify 1.2.0 and existing hardening as shipped. The `0.3.1` critical-security exception, private disclosure process, and existing safety boundaries remain; this round's new protections are not attributed to older releases. ([#333](https://github.com/Eclipseic1848/CoreMind/issues/333))

- **Release materials and validation:** synchronize 1.3.0 package versions, module and TTY templates, freeze the bundled Worker, add bilingual migration and release materials, and include the new fixed notes in existing regression checks. Publication still requires final-commit strict qualification and public reinstall checks. ([#334](https://github.com/Eclipseic1848/CoreMind/issues/334))
- **Installation and navigation consistency:** align bilingual quickstarts, CLI/configuration guides, npm/Python package descriptions, and documentation navigation with the 1.3.0 installation target, current qualification, and 1.2→1.3 migration, retaining historical guides and existing safety, trust, and certification boundaries. ([#346](https://github.com/Eclipseic1848/CoreMind/issues/346))

### Compatibility and publication boundaries

Config/Protocol versions do not change: Config v2/v3, Protocol v1/v2, and the unified Node Runtime remain. `ToolPolicy` gains optional `protectedPaths` constructor entries, and the `identity` argument of `authorize()` gains optional `signal?: AbortSignal`; existing calls remain compatible. Upgrade the SDK and bundled Worker together and retain existing fingerprint checks. Formal publication still requires strict Provider, both-platform engineering/stability/coverage/real PTY, and public download/reinstall evidence bound to the final main commit, current version, Runtime/Worker, and exact artifacts. Older certification, historical exceptions, and individual CI runs do not qualify this release; external effects still require human reconciliation.

## 1.2.0

Unpublished 1.1 development is included in 1.2; public users migrate directly from 1.0.1. See the [bilingual release notes](docs/release/notes/v1.2.0.md) and [migration guide](docs/migrations/1.0-to-1.2.en.md).

### Features and fixes

- Include standard Skills, durable control, controlled MCP/explicit authentication, Config v3 discovery, terminal evidence, and documentation rendering fixes.
- Fix Session multi-holder writes, stale history, and JSONL tail recovery; local hard-link leases are not distributed locks.
- Validate complete final tool-argument structure and historical thinking by model identity, retaining original Sessions, answers, and tool pairing.
- Bound explicit transient retries; pause after started writes, external effects, or delegation, while pure reads retain retry.
- Output limits return `failed` / `model_output_limit` with partial text, without attached tool execution or orchestration continuation.
- Custom compatible endpoints support keyless/Header-only use without anonymous fallback on missing explicit credentials. Bounded CLI/Worker output and critical-delivery settlement retain approval/cancellation input.
- Check seven-member actual consumer dependency graphs and Worker/wheel build identity, retaining critical Fact synchronization and atomic owner publication.

- Repeated Agent/Step/Call identities reject readmission during execution and same-Run recovery, preserving first facts, bindings, and valid new identities. The fix has merged and passed both-platform CI.

- The golden-example documentation generator preserves the verification-repair example's hand-maintained materials instead of overwriting them with generic templates; the five-example index and other generation paths remain intact.
- Fix SDK shutdown after an ordinary project-script denial: preserve the prior quiescent state only when entry inspection has completed and the Runtime has not been created. Read or factory failures and a previously unsettled execution state retain conservative handling.

### Migration boundaries and publication requirements

Critical journal prefix processing and Python four-bucket draining have merged with acceptance. Cache hits reduce parsing/serialization, not complete reads/writes; draining is neither a server acknowledgement nor durable-cursor advancement. Explicit trust before project-script imports and grapheme editing/bounded terminal history are supported. Loading trust is neither execution permission nor an OS sandbox. Config v2 and Protocol v1/v2 remain supported; upgrade SDK/Worker together, with the v2 fingerprint determined by the final Schema. Stop processes and back up before upgrading; roll back programs and earlier state together to 1.0.1 and reconcile external effects.

Windows MCP startup uses fixed Job assets and a thin launcher while retaining the original 15-second call and 60-second connection gates. Formal publication requires strict Provider, both-platform engineering/stability/coverage/real PTY, and public download/reinstall evidence bound to the final commit and exact artifacts. Focused verification is not external interoperability or an overall performance result.

## 1.1.0 — Unpublished historical draft; included in the 1.2.0 target

### Added and improved

- Standard `SKILL.md` files provide an index and on-demand `load_skill`. Selected bodies freeze when the Runtime is created and resume from the original snapshot; loading a Skill grants no permissions.
- Durable `/steer` and `/follow-up` add input within the same Run. The `accepted/applied/rejected/duplicate/conflict` control receipts remain separate from input claim and completion.
- Local MCP stdio tools start only after explicit configuration, permission, and budget admission and settle on completion or cancellation. A trusted host process is not a sandbox.
- Controlled HTTP MCP binds a fixed target, exact resource URIs, and environment or `SecretRef` credentials. Resource contents cannot cause arbitrary host-path reads, and Child Runs inherit no MCP authority.
- Explicit host OAuth login uses PKCE, state, and a controlled loopback callback, with cancel, exit, and logout. It does not open a browser automatically or treat business 401/403 responses as permission to log in.
- Explicit Config v3 `deferred` tools support Chinese and English lexical discovery. Declarations are isolated per execution; durable installation takes effect on subsequent requests, and generation and selection facts are rebuildable. Discovery grants no execution authority.
- The terminal correlates approvals, results, durations, and Effects by actual Run/Agent/Step/Call and distinguishes stored and blocked Artifacts. Coalesced Chinese input, grapheme deletion, paste-as-draft, and exit settlement retain explicit semantics.
- Restore documentation navigation and theme titles while preserving literal configuration and release-note placeholders.
- Remove redundant disk synchronization of temporary FileRunStore locks while preserving atomic publication of complete owners, critical Fact synchronization, and cancellation quiescence conditions.
- Establish a dedicated Windows Job before starting a local MCP service; shutdown requires confirmation that all descendants exited. Cleanup failure never reports quiescence, and policies that block the helper or Job reject the service before execution.

### Upgrade, compatibility, and release qualification

Config v2, omitted or explicit `direct` tools, and Protocol v1 remain compatible; `deferred` requires explicit Config v3. New features require matching SDK and bundled Worker capabilities; Protocol v2 also requires matching Schema fingerprints. Node.js ≥ 22.19 is required, and the Python SDK requires Python ≥ 3.10. Unknown effects still require human reconciliation before resume. Skill loading and tool discovery grant no new permissions. Real external authorization-server interoperability and global paired performance gains are not certified.

This section preserves unpublished 1.1 development history included in the 1.2 target; it does not establish a stable 1.1 release. Actual 1.2 availability and qualification require the final version, commit, and exact artifacts. Published 1.0.1 and earlier records and license notices remain unchanged.

## 1.0.1 — 2026-09-25

### Fix

- Preserve `properties`, `required`, and other JSON Schema fields in Protocol v2 tool registration so Python SDK tools reach model requests intact ([#234](https://github.com/Eclipseic1848/CoreMind/issues/234)). Rebuild the bundled Worker and cover the protocol and SDK-to-Worker-to-model path with regression tests.

## 1.0.0 — 2026-09-24

### Fixes and hardening

- File approval, Checkpoints, and execution share frozen targets. Git disables external helpers and bounds reads. Parallel Drivers retain distinct cancellation and fact identities.
- Run admission and independent resume operations are durable. Invalid resume is rejected before admission; shutdown races produce a queryable terminal result or preserve the original pause. Projection watermarks share the returned snapshot; event pagination avoids an unused full projection copy.
- Network permission no longer preapproves writes or external effects. Windows Shell requires full, workspaceOnly=false, and network=allow together. Linux Web tools declare a separate host network environment, with Child policy checks and cancellation settlement, without inheriting Shell sandbox claims.
- Trace redacts recognizable credentials in structured events and chunked text while preserving numeric and authorization contracts. Credential-bearing step candidates fail before persistence and host verification; ordinary candidate text and hashes stay unchanged.
- Summaries use resolved Provider credentials and the original Run budget, deadline, and cancellation. Exhausted token/cost budgets reject the next model request; over-budget summaries no longer report success.
- v1 Python tools correlate Run/Call identity, release local waits on cancellation, isolate late results, and do not claim quiescence while external functions remain unsettled. v1 chat preserves caller run_id. Ordered user callbacks run outside protocol reading to prevent reentrant deadlocks.
- CLI --print emits only the body. Readline handles /abort during a reply and drains stale approvals; /exit still waits for the current reply. TUI bounds retained history without losing unsettled tool identities.

### Upgrade and capability boundaries

- Config v2, Protocol v1/v2, and the unified Node Runtime remain. Python requires Node.js >=22.19; Git tools require Git >=2.36. v1 adds negotiated scopedToolResults and optional tool_result.runId; older Workers receive no unnegotiated field.
- SDK and bundled Worker must match strict Schema fingerprints. New versions read old journals; old programs cannot continue writing journals containing admission facts. Back up persistent state before upgrading; rollback requires matching programs and backups.
- Streaming fragments without whitespace may wait until the turn ends. An unclosed fragment exceeding 65,536 characters, or a step containing recognizable credentials, fails with redaction_failed.
- This release adds no hosted API, multi-tenant service, pure Python Runtime, MCP/LSP, durable detach, or official macOS support. Forty configurable Providers are not forty certified Providers. Publication requires strict-provider evidence bound to this version, final commit, and Runtime digest, plus both-platform Candidate/PTY and public artifact reinstall checks. Older release exceptions do not apply.

## 0.8.0 — 2026-09-08

### Added

- Hosts can independently verify a candidate before its Run succeeds. Verification requests and decisions are durable. Rejection uses the same Run's bounded Loop repair; success requires an applied acceptance. Protocol v2 and the Python SDK support the flow, with fail-closed pause, cancellation, and cold recovery.

### Fixed

- Child Runs without an explicit output limit use the selected model's output limit, capped by the child token budget, instead of treating the cumulative budget as model output capacity.
- Child Run read tools now check the actual workspace-root target when a path is omitted, preserving the allowed path scope.
- Checkpoint Restore acquires an exclusive workspace write lease and retains checks against overwriting subsequent edits.
- Overlapping ChatSession and Runtime execution is rejected until the active operation, including cancellation cleanup, settles.
- Run-level maxTurns is reserved before model requests across sequential workflows, quality retries, and parallel steps. Existing maxRetries semantics for HTTP transport retries remain unchanged.
- Python event-handler exceptions no longer interrupt protocol reading; diagnostics retain only the exception type.
- Script tools use configured names without mutating a shared imported object when loaded under multiple aliases.
- TUI message state is immutable and tool results match callId, preventing out-of-order or unknown results from changing unrelated calls.
- web-fetch limits actual response bytes to 2 MiB, cancels oversized responses, and preserves streaming UTF-8 decoding and cancellation cleanup.
- Windows session-open locks tolerate transient EPERM/EACCES while still requiring exclusive creation; persistent permission errors fail within a bounded wait.
- The documentation release fallback specifies its repository. Host-verification and Windows CLI tests allow disk/startup time without changing production timeouts.

### Scope and qualification

This version does not add MCP/LSP, a new remote execution environment, durable detach, or consumer-project changes. Configurability of 40 providers does not certify them. The historical 0.7.0/0.7.1 exceptions do not apply to 0.8.0. Publication requires current-version, commit, and Runtime-bound strict certification, both-platform Candidate/PTY checks, and public artifact reinstallation.

## 0.7.1 — 2026-09-03

- Release and documentation workflows now use pinned npm `11.5.1`. P0 network waivers bind candidate and final Runtime digests separately, preventing toolchain drift or digest reuse from producing an incorrect deployment or reinstall result.
- The Execution Security Gate recognizes additional sensitive Header aliases. Credential Headers such as `api-key`, `x-auth-token`, `x-access-token`, `x-goog-api-key`, and `x-amz-security-token`, like the existing authentication Headers, reject literals and require an environment reference or host `SecretRef`.
- Artifact import validates symlinks, canonical paths, and file identity before reading, then rechecks identity before deleting a temporary source. Valid ordinary temporary files retain the existing redaction, preview, storage, and cleanup behavior.
- Normal `FileRunStore` append writes only the new JSONL Fact instead of rewriting the full history. Incomplete-tail repair, sequence conflicts, Writer locking, and critical-sync semantics remain unchanged.
- Protocol v2 start and tool-result idempotency state is reclaimed after terminal completion and duplicate/conflict decisions can be rebuilt from the authoritative Runtime journal. The wire contract is unchanged; Protocol v1 remains supported with no approved removal plan.
- The TUI preserves unsent ordinary input while a Run is busy, while `/abort` and `/children` remain available and idle submission is unchanged.
- Release failures print concrete P0 blockers, always upload the failed report, and still run public npm/PyPI reinstall verification after public artifacts exist. The final workflow remains failed when qualification fails. Python package metadata now declares `Production/Stable` maturity.
- The `v0.7.1` release line unifies the GitHub Release, eight npm packages, and PyPI package; each live channel remains authoritative for public availability. The checked-in ledger has no same-version static Provider record, but formal publication requires a strict-provider workflow Artifact bound to the candidate commit and Runtime digest and cannot reuse the one-time `0.7.0` network exception.

## 0.7.0 — 2026-09-02

- Provider certification now binds the same protected-main candidate Runtime package and its actual SHA-256, then runs parent-model, Delegation Tool, Child Run, controlled child Tool, structured-result, and cancellation-convergence checks with zero automatic retries inside explicitly approved provider, model, credential-source, cost, and duration bounds. Failures, exceeded bounds, unknown Effects, or incomplete evidence cannot update the success ledger.
- Both Ubuntu and Windows candidate matrices passed in strict run `33582995518`. The first `alibaba-model-studio/qwen-plus` request then failed with `provider_transient / Request timed out` before an HTTP response, with no automatic retry and no successful Provider artifact. In Issue #113, the maintainer accepted a `0.7.0`-only network exception bound to the exact run, failed job, and Runtime digest. It is not a live-provider certification and cannot be reused by later releases.
- Added backend-neutral `SecretRef` values and host-injected `SecretResolver`, resolved only at the Provider Adapter boundary. Plaintext credentials fail with `execution_security_violation`; missing environment values, resolvers, or empty results fail with `secret_reference_unresolved` before Provider, Tool, Child Run, or Fact side effects, without fallback or disclosure in errors and persistence.
- Added a single typed Error Contract registry owned by the Protocol package, covering stable CoreMind codes and their Run-status, cancellation, retry, and human-action classifications. Config, Runtime, Provider, Tool, Child Run, Evaluation, Protocol, Worker, CLI, TUI, and both SDKs now use that contract. Protocol v1/v2 schemas, the fingerprint, and public Outcome types derive from the registry, while the Python package ships a generated read-only classification artifact checked entry-for-entry. Custom tools explicitly declare expected `tool_execution_failed` results with `ToolExecutionError`; bare Adapter failures and other unknown external codes enter Outcomes and durable Facts only as redacted audit data and converge publicly to the pausing, non-retryable `unclassified_error`. TypeScript and Python CI gates reject unregistered CoreMind-owned codes.
- Unified subagents as complete Child Runs with stable parent-child identity, idempotent delegation, monotonic authority, parent budget reservation, structured cancellation and join, orphan audit, and recursive tree projection.
- Config now gives each parent Agent an isolated six-dimensional Delegation Budget pool, with tighten-only defaults of depth 3, four active children, and 32 total descendants. Initialization failures proven to precede the first delegation Fact release reservations; a successful creation or an unknown critical creation-Fact commit retains both identity and budget, with no unused-capacity refund. The same DelegationId and input return the original ChildRunId, while changed input conflicts without a second execution.
- A real Child Runtime adapter verifies the same authority, RunId, AbortSignal, task, actual model, canonical workspace, permissions, tools, environment probe, and finite budget before execution.
- Protocol v2, Worker, TypeScript `RunResult`, CLI JSONL, TUI `/children`, and the Python bundled worker share one Fact Projection. One thousand deterministic interleaving seeds cover sibling concurrency, duplicate delegation, cancellation, failure, and join.
- The headless CLI now exposes Child Run parent-child identity, target, status, Outcome, and Recovery through human summaries and stable `child_run` JSONL events. Through the bundled Worker, Python observes the same persisted tree in v1 structured results and v2 events/query, without standalone spawn, list, resume, or detach entry points.
- The TUI summary now highlights Child Run count, active descendants, and unhandled risk. Through the read-only `ChatSession.inspectCurrentRunProjection()`, `/children` expands already persisted canonical Facts into the current or terminal tree with identities, targets, budgets, status, Outcome, Recovery, and risk text. `delegate` approval cards prioritize the target, bounded task summary, explicit references, and tightened budget, and state that approval creates only the Child Run rather than pre-approving child Effects; unsupported child-specific disposition controls are not fabricated.
- Every Runtime entry point now shares the delegation approval matrix: `ask` approves every request; `assisted` auto-approves only a Config target explicitly marked `preapproved: true` when every limit passes; and `full` cannot override deny rules, the target allowlist, budgets, non-expanding tools, paths, network, or credentials. CLI/readline and TUI both show the fixed target, bounded task summary, six-dimensional budget, and limits. Approval Facts carry both the argument fingerprint and the exact Child Run input fingerprint used by the creation Fact, while the child retains independent ToolPolicy and Effect approval Facts.
- Cross-process acceptance covers bounded cancellation and eventual join by the formal Delegation Tool using the Child wall-time limit; Host-crash orphan audit followed by Protocol v2 tree recovery from the same Fact prefix; Child Worker crash; no surviving child process after parent cancellation; no Provider or Effect replay; and a single Writer under parent-child workspace contention. The merged P0 implementation and the strict candidate's Node 22 engineering, package, and real-TTY gates pass on both platforms. Durable detach remains unsupported.
- The root version, eight npm packages, exact internal dependencies, Python SDK, bundled Worker, module contracts, documentation, and Release Please metadata agree on stable `0.7.0`. Source development and CI pin npm `11.5.1` so a retired legacy audit endpoint cannot reject a valid workspace tree. The `v0.7.0` tag, [GitHub Release](https://github.com/Eclipseic1848/CoreMind/releases/tag/v0.7.0), eight npm packages, and [PyPI package](https://pypi.org/project/coremind-ai/0.7.0/) are published at the same version.
- The phase gate updates the bilingual README and security policy. The Code of Conduct, contributing guide, and MIT License have no changed facts, process, or contacts and remain unchanged.

## 0.3.2 — 2026-08-26 (merged candidate, unpublished)

### Replay and explicit observability

- Added deterministic `ReplayKit` reconstruction from fixed Run Facts and Provider-request fixtures, covering RunSnapshot, Context, Artifacts, RecoveryDecision, and local observations. Historical 0.3.0/0.3.1 Facts without Telemetry fields are marked `legacy_default`.
- `RunResult.observability`, CLI JSONL, TUI `/observability`, Worker, and Python SDK now share one Fact Projection for Run/Turn/Call state, timing, errors, Context, Artifacts, shared state, Telemetry mode, redacted origin, authorization scopes, and delivery queues.
- Telemetry defaults to `DISABLED` without constructing an Exporter or reading credentials. `FEEDBACK_ONLY` accepts only persisted consents bound to the same run and canonical Fact-prefix fingerprint, while `content` requires separate consent declaring retention purpose and revocation method. Mode, target, field, or scope-fingerprint mismatches fail closed.
- Exporter DNS/TLS/401/429/timeout, queue-full, duplicate, drop, redaction, and shutdown-timeout failures update only a disposable delivery projection; they cannot alter RunOutcome, Facts, or recovery. `handed_off` explicitly does not mean receiver-side delivery.
- The current source provides an injectable Exporter seam, a trusted-Adapter receipt contract, and offline fault evidence only. Core validates exact origin, resolved addresses, redirect/proxy denial, strict TLS, and the receipt fingerprint, but the receipt does not prove real network-policy enforcement. It adds no OTel dependency and has not run a live OTLP endpoint, credential, or Telemetry egress. The separate `0.3.2` seven-check Provider certification does not substitute for Telemetry-egress verification.

### Context lifecycle and long tasks

- Resolve context windows, output limits, and evidence for the actual provider/model and request. Trusted candidates use a safe intersection; unknown, conflicting, route-mismatched, output-over-limit, or unmeasured multimodal capabilities fail closed before the provider call.
- Budget the exact output request, stable prefix, tool schemas, structured output, protocol overhead, and safety margin. Compaction replaces the old prefix with task state projected from Runtime facts while retaining the previous complete turn and active unfinished user message.
- Persist every summary in the session with a verifiable parent-linked ledger, rebuilding from canonical session messages at the depth limit. Missing durable sessions, artifact drift, or corrupt lineage return a structured pause without silent truncation.
- Runtime, Protocol, CLI, and both SDKs share budget, compaction, and failure projections. A provider-reported overflow never blindly retries the same request. Live-provider certification is a separate evidence gate, and the `0.3.2` candidate completed its seven-check revalidation.

### Tool capability and recovery

- Resolve and persist one immutable `ResolvedToolCapability` for every Tool Call, giving Policy, Approval, Checkpoint, and all four entry-point projections one safety decision source.
- Fail closed for unregistered, incomplete, conflicting, or cross-dimensionally unsafe declarations; an External Observable Read is no longer considered replay-safe from its name or `replay: safe` alone.
- Preserve legacy `effect` inputs through conservative migration, while projecting 0.3.0/0.3.1 records without Capability Facts explicitly as `legacy/unknown`.
- Added one Tool Call lifecycle reducer with orthogonal result axes; success, denial, tool failure, persistence failure, cancellation, and timeout now converge to one offline-reconstructible terminal state.
- Unified recovery decisions for Runtime, RunSnapshot, Worker, and both SDKs on the persisted lifecycle projection; a non-idempotent or unknown Effect is never replayed automatically once it may have started.
- Added ordinary/critical capability and acknowledgement contracts to `RunStore`; File Store claims only the boundary verified by Windows/Linux process-crash probes, while Memory Store no longer presents memory visibility as critical durability.
- Checkpoints, started Receipts, and critical Tool Results now use critical barriers around Adapter execution; failures keep execution, Effect, and persistence axes orthogonal and expose level-specific metrics.

### Provider compatibility

- A custom OpenAI-compatible Provider may explicitly declare `thinkingFormat: qwen`. When its Agent uses `thinkingLevel: off`, the Runtime sends `enable_thinking: false` through the public configuration contract without opening arbitrary request-body passthrough.
- Custom Providers now reject fields outside their schema, preventing credentials or unaudited parameters from being injected as arbitrary request data.

### Release engineering and candidate status

- Synchronized all eight npm packages, exact internal dependencies, the Python package, 21 module contracts, real-terminal evidence templates, and the bundled Python worker on `0.3.2`.
- Bound the Release Please draft-conversion step to the current GitHub repository so a workflow without checkout can locate the new PR; it still cannot merge, tag, or publish automatically.
- The phase-gate review synchronized the README and security policy. The Code of Conduct, contributing guide, and MIT License remain unchanged because no facts, process, or contact details changed. GitHub About is synchronized separately as a repository setting within the same gate.
- This entry describes an unpublished candidate merged into `main`. The `0.3.2` Node 22 both-platform CI, seven-check live Provider certification, and RC acceptance are complete. Tag, registries, GitHub Release, and post-release public-document synchronization have not been performed, so the current public stable release remains `0.3.1`.

## 0.3.1 — 2026-08-21

### Runtime facts and identity

- Added typed Run, Turn, Step, Call, Receipt, Approval, Checkpoint, and Operation identities while preserving the existing public string-facing API.
- Made Session, Run, and compaction records reconstructible across current and `0.3.0` historical data, including deterministic Provider-request replay fixtures.
- Added independently executable I-1 through I-12 correlation checks with `off`, `eval`, and release `gate` modes; versioned fixtures cover current and legacy facts.

### Cancellation and recovery

- Moved abort admission ahead of Trace and journal persistence, converged late events at the guard, and kept only confirmed transcript/session facts after interruption.
- Added durable input receipts, claimed/completed/discarded transitions, quiescence detection, and resume continuity without persisting prompt text.
- Added a 1,000-seed cancellation race matrix, delayed-provider isolation checks, four-entry-point cancellation coverage, and replayable failure diagnostics.

### Release engineering

- Kept ordinary feature PRs on an explicit deferred Provider-certification path while Release Please candidates, `main`, and manual runs retain strict certification.
- Fixed manifest mode ignoring the manual `release-as` value: candidate preparation now uses the non-manifest entry that binds the input version, then immediately and idempotently converts the new PR to draft.
- Synchronized all eight npm packages, exact internal dependencies, Python metadata, module contracts, and real-terminal evidence templates on `0.3.1`.
- Fixed module changelog generation to use the candidate date instead of the historical `2026-08-12` constant.

### Publication status

- `alibaba-model-studio/qwen-plus` completed the seven-check live certification on the `0.3.1` Runtime. Both-platform CI, P01-P20, real pseudoterminals, strict preflight, and the automated RC matrix passed; the final release commit is `bdc8eb8ef66c586212311ab6e071e502c9dd8cb2`.
- The `v0.3.1` tag, [GitHub Release](https://github.com/Eclipseic1848/CoreMind/releases/tag/v0.3.1), all eight npm packages and `latest`, [PyPI](https://pypi.org/project/coremind-ai/0.3.1/), provenance, the standalone source ZIP, and the bilingual documentation site are published. Clean public-registry installation and Release-asset hash verification passed.

## 0.3.0 — 2026-08-14

### Stabilization result

- Completed clean-environment Windows/Linux dogfooding of the public `0.3.0-rc.2` npm CLI, TypeScript SDK, PyPI Python SDK, and independent source ZIP, plus maintainer-run Windows TUI checks M01-M09. No stable-release blocker was found.
- No `0.3.0-rc.3` is created merely to consume a version number. That candidate synchronized stable versions, release metadata, and required documentation without adding user-visible functionality or changing Config, Protocol, outcomes, permissions, effects, or recovery semantics.
- Aligned all eight npm packages, exact internal dependencies, the Python package, module contracts, real-terminal evidence templates, and the Release Please manifest on `0.3.0`. Historical rc.2 artifacts, acceptance records, and provider evidence remain immutable.
- Fixed release synchronization so an `0.3.0-rc.2` module heading cannot be mistaken for an `0.3.0` heading, with a focused regression test.
- Revalidated `alibaba-model-studio/qwen-plus` on the `0.3.0` release Runtime across streaming, tool calls, structured results, multi-turn state, abort, error mapping, and long context. The evidence records only synthetic-data summaries, the version, release source commit, and Runtime SHA-256.

### Publication status

- The full both-platform automated gates, exact `main` identity, final Windows maintainer acceptance, and Release Readiness completed successfully. The final release commit is `dc6e45489b06f3c28da1934f063fbfbc671c05ef`.
- The `v0.3.0` tag, [GitHub Release](https://github.com/Eclipseic1848/CoreMind/releases/tag/v0.3.0), all eight npm packages and `latest`, [PyPI](https://pypi.org/project/coremind-ai/0.3.0/), the standalone source ZIP, and the [bilingual documentation site](https://eclipseic1848.github.io/CoreMind/en/) are published. Publicly downloaded artifacts match the hashes from the single release build.

## 0.3.0-rc.2 — 2026-08-12

### Reliability and security

- Lifecycle extensions now share recursive redaction. Extensions without credential capability no longer receive cookies, private keys, sensitive URL parameters, or command values.
- RunState and operation logs are validated in persisted order. Only a syntactically torn JSON tail is repaired; semantic corruption or reordering fails closed.
- Tool side effects are marked started only after approval. A denied approval produces a `not_started` receipt, so the paused run can resume from a stable boundary.
- Per-run side effects, idempotency keys, and timing now live in a dedicated coordinator to reduce Runtime orchestration coupling.

### Harness, Loop, and SDKs

- Coding and engineering success is bound to Runtime-observed executions, command exit codes, test classification, checkpoints, and diffs. A caller-provided PASS string cannot satisfy delivery evidence.
- Engineering evidence configuration, nested Protocol schemas, and public type contracts are stricter. Public TypeScript declarations no longer expose low-level runtime dependency types.
- Provider credentials resolve only from the explicitly injected environment, preventing embedded tests and host processes from silently sharing credentials.
- The Python wheel now includes a Worker manifest with version, protocol, and SHA-256. The SDK rejects a bundled Worker whose version or content drifted.

### CLI, templates, and release engineering

- `coremind create` explicitly selects provider, model, and credential environment variable. Non-interactive creation without a provider fails with a repair command, and `coremind providers` separates configurable entries from certified ones.
- Default templates use the currently certified provider. Blog, contract, and weekly-report templates reduce repeated approvals and prohibit invented business facts.
- Windows and Linux CI now run real pseudoterminal P20 checks for launch, help, status, streaming, approval denial and allowance, session resume, checkpoint diff and restore, abort, and exit on the same commit.
- Releases accept only the latest `main` commit with successful same-commit CI and P20 evidence. npm, PyPI, and GitHub Release continuation skips only byte-identical existing assets and fails on conflicts.
- Version synchronization covers the root manifest, eight npm packages, the Python SDK, 21 modules, P20 templates, and generators. Public docs no longer hard-code a drifting Markdown-file count.

### Known boundaries

- Live external same-task model comparison, certification of the other 39 providers, formal macOS support, and the complete Web development environment remain later roadmap work.
- Coverage keeps its per-platform non-regression gate. Repository-wide 80% and critical security-branch 90% remain improvement targets and are not achieved by lowering thresholds.

## 0.3.0-rc.1 — 2026-08-12

### Closure and release preparation

- Synchronized the root manifest, eight public npm packages, exact internal dependencies, lockfile, and Python SDK to npm `0.3.0-rc.1` / Python `0.3.0rc1`.
- Added bilingual 0.2-to-0.3 migration guides, known limitations, and a bilingual SOP/Skill index for all 21 modules; synchronized the root README, public roadmap, provider status, and release SOP.
- Extended `.gitignore` for virtual environments, type-checker caches, coverage data, and local registry credentials. Source archives continue to exclude internal analyses, handoff notes, sessions, run evidence, secrets, caches, and build outputs.
- Added a Markdown gate for Chinese/English paragraph boundaries and split bilingual package READMEs into independent language sections instead of appending an English translation to a Chinese description.
- Changed the both-platform CI checkout to full history so the frozen baseline can resolve the immutable `v0.2.0-rc.1` tag, with a workflow-contract test preventing shallow-checkout regression.
- Aligned CI and documentation workflows on the same current pinned Action commits used by the release workflow, removing legacy-runtime deprecation warnings while retaining full commit-SHA pinning.
- The frozen-baseline command now rebuilds all eight public packages before collecting API contracts, so stale `dist` output cannot hide source-level type drift. The Runtime denial-stop hook remains internal and does not expand the public API.

### Current verification evidence

- The P01-P19 test anchors are synchronized with the RC automated matrix. Across the repository, 69 test files pass and one is conditionally skipped; 466 tests pass and four are conditionally skipped. The Python SDK and real bundled Worker pass 10/10, and offline Coding Eval passes 6/6.
- The first Windows P20 run found that a model could treat a human denial as an ordinary tool error and request approval again. The Runtime now blocks the denied tool and later unapproved calls in the same batch, returns `paused` after the batch is reconciled, and makes no next model request. In a sequential workflow, the denied step saves no output and no later step starts. Single-tool, mixed-tool, and two-step workflow regressions all assert zero write side effects.
- The repaired product source completed three stability runs with zero drift. After adding the deterministic release-template version contract, the final repository suite passes 466 tests with four conditional skips. Coverage is 75.83% lines, 73.93% statements, 83.19% functions, and 66.96% branches. The non-regression gate passes, while the repository-wide 80% and selected 90% safety-branch targets remain long-term goals.
- All eight npm tarballs pass content allowlists, publint, type resolution, clean-project installation, and ESM imports. The CLI reports `coremind v0.3.0-rc.1`.
- The Python wheel passes content checks, clean-venv installation, version parity, and bundled-Worker startup. The standalone source ZIP completes clean installation, build, contract checks, and CLI startup in isolation.
- Contracts pass for 21 modules, five golden examples, 14 bilingual documentation-site pairs, and 410 Markdown files, including strict UTF-8, local links, public identifier boundaries, and Chinese/English paragraph separation.
- `alibaba-model-studio/qwen-plus` completed live streaming, tool-call, structured-result, multi-turn, abort, error-mapping, and long-context checks against `0.3.0-rc.1`. The redacted evidence contains no secret, prompt body, or response body.

### Release gates

- Windows and Linux P20 real-TTY evidence must bind to the same final source commit; historical `0.2.0-rc.1` evidence cannot be reused, and merge or tag operations must not change the accepted source content.
- All 40 providers are configurable. One has completed the seven-check live revalidation for `0.3.0-rc.1`, while the other 39 remain configurable but uncertified. Both-platform CI on the final source commit remains mandatory before publication.
- The phase-two live external same-task model comparison was explicitly deferred. Offline 6/6 evidence does not establish live-model quality.
- A tag, GitHub Release, npm publication, or PyPI publication may occur only after these gates pass and the final clean-worktree preflight succeeds.

## 0.3.0-beta.2 — 2026-08-11 (source candidate, unpublished)

### Added

- Limited lifecycle extensions to `before-model`, `before-tool`, `after-tool`, and `run-finished`. Extensions declare trust, capabilities, and grants explicitly; unknown project extensions are not loaded by default.
- Added the lightweight experiment → arm → run → trace contract with version, environment, input fingerprint, random seed, run, complete trace, and existing grader results.
- Added `RunResult.snapshot` plus Protocol validation so CLI, Worker, TypeScript, and Python share operation, outcome, metrics, evaluation, trace, checkpoints, artifacts, extension receipts, and resumability.
- Added TUI `/artifacts` and `/context`; `/status` now covers terminal state, recovery, compaction, artifacts, and evaluation.
- Expanded provider certification to seven checks: streaming, tool calls, structured results, multi-turn, abort, error mapping, and long context. Older five-check evidence remains traceable but no longer counts as current certification.
- Added the twenty-first capability module, Runtime Lifecycle Extensions, and synchronized recovery, evaluation, provider, CLI, and both-SDK SOPs, Skills, bilingual guides, and examples.

### Safety, evidence, and boundaries

- An extension may deny a tool but cannot approve an operation rejected by the permission layer. Extension timeout or failure cannot bypass permissions or checkpoints or rewrite the true terminal state.
- Targeted core/protocol/CLI tests passed 88/88, Python SDK and real Worker tests passed 10/10, and Coding Eval passed 6/6. Repository tests passed 458 with 4 conditional skips.
- Coverage is 75.76% lines, 73.86% statements, 83.13% functions, and 66.85% branches; the non-regression gate passes, while the long-term 80% repository and selected 90% safety-branch targets remain open.
- All 40 provider entries are configurable, but none has completed the new seven-check live revalidation. Linux CI, real TTY acceptance on both platforms, and live-provider revalidation remain RC prerequisites.
- This candidate does not add a Web UI, an independent Python Loop, an extension marketplace, or a second terminal-state model.

## 0.3.0-beta.1 — 2026-08-11 (source candidate, unpublished)

### Added

- Promoted coding from an example composition to a first-party Engineering Kernel inside the Runtime, exposing repository inspection, explicit environment selection, repository maps, six-phase engineering plans, bounded verify/repair loops, and delivery evidence.
- Standardized read/search/write/edit/process/Git contracts. Every file change must reference a pre-write checkpoint, while process and network access continue through the shared permission boundary.
- Added deterministic TypeScript and Python cross-file defects, wrong commands, approval denial, abort, diff, and restore cases alongside the existing real single-file defect evaluations.

### Evidence and boundaries

- Repository tests: 443 passed and 4 conditionally skipped. Coding evaluation: 6/6. Coding Kernel coverage: 92.45% lines and 87.12% branches.
- A test that did not run or failed cannot be claimed as passed. Ambiguous language, package-manager, or test-command evidence requires an explicit user choice.
- This candidate does not add browser automation, desktop control, an LSP cluster, worktree orchestration, or an extension marketplace. Config v2, Protocol v1, and generic terminal semantics remain unchanged.

## 0.3.0-alpha.3 — 2026-08-11 (source candidate, unpublished)

### Added

- Added a byte-stable context prefix and SHA-256 fingerprint with fixed ordering for core rules, project instructions, tools, stable facts, and skills.
- Added a controlled artifact store that streams large output into the workspace while exposing only a bounded head-tail preview, summary, hash, and relative reference to the model.
- Added context/artifact metrics, real cache read/write token accounting, offline strategy comparison, and the twentieth bilingual capability module.

### Security and compatibility

- Suspected credentials never enter previews or artifacts. Untrusted full-output paths are not read or deleted, and resolved artifact paths cannot escape the workspace.
- Config v2 and Protocol v1 requests are unchanged. `RunMetrics.context`, `RunMetrics.artifacts`, and `RunResult.artifacts` are additive optional fields that normal runtime results populate.
- Local deterministic compaction remains the default. Project memory is never created automatically, and candidate strategies do not switch themselves on.

## 0.3.0-alpha.2 — 2026-08-10 (source candidate, unpublished)

### Added

- Added a durable operation envelope and `RunResult.operation` so CLI, TUI, TypeScript, and Python read the same run state.
- Added one Memory/JSONL Session conformance suite plus RunState fault-injection, competing-writer, and incomplete-tail recovery tests.
- Added the nineteenth capability module, Durable Runs and Recovery, with bilingual README/GUIDE/SOP documents, a Skill, examples, and migration/rollback guidance.

### Changed

- RunState now uses a single-writer lock, consecutive sequences, and temporary-file atomic publication. Automatic repair is limited to an incomplete final line after complete records.
- Tool calls, effect receipts, checkpoints, operations, and terminal records share run/call/idempotency correlation. Uncertain effects or effects without stable ownership are never replayed automatically.
- A legacy schema-v3 Session receives a `.v3.backup` before first-open migration. Migration is idempotent and fails closed without replacing entries that cannot be represented losslessly.

### Compatibility and rollback

- Config v2 and Protocol v1 requests are unchanged. CLI `run_result` adds only the `operation` field while preserving existing fields and exit codes.
- Terminal operations cannot resume. Legacy sessions can roll back from the documented backup; external effects still require business-system idempotency or human verification.

## 0.3.0-alpha.1 — 2026-08-10 (source candidate, unpublished)

### Added

- Added a CoreMind-owned Runtime compatibility report, exposed through the TypeScript SDK and `coremind doctor`, for dependency-family, adapter, error-mapping, and capability checks.
- Added an immutable reference baseline and a separate candidate baseline. Candidate updates require an explicit reason and cannot overwrite the `0.2.0-rc.1` evidence.
- Added dependency lockstep, integrity reporting, and CI gates. The source candidate currently exposes 39 inherited Providers plus one CoreMind-native entry.

### Changed

- Aligned the three critical runtime dependencies to one exact version family and removed cross-version tool bridges.
- Adapted Session persistence to the versioned repository interface while preserving the `session.dir/<id>.jsonl` public path and explicit corrupt-file failure semantics. Backup-backed idempotent migration is delivered by the later alpha.2 candidate.
- Added the eighteenth capability module, Runtime Dependency Adapters, with tests, bilingual README/GUIDE/SOP documents, a Skill, examples, and migration guidance.

### Compatibility and rollback

- Config v2, Protocol v1, RunOutcome, permission, Checkpoint, and recovery semantics are unchanged.
- Any unadaptable message, tool, usage, error, or Session drift requires a whole-family rollback; mixed versions are not supported.

## 0.2.0-rc.1 — 2026-08-09

### Added and fixed

- Runtime, ChatSession, and CLI now return one terminal result contract for success, failure, pause, abort, timeout, and budget exhaustion. CLI exit codes are stable and JSONL ends with `run_result`.
- `--print` and `--json-events` are mutually exclusive so plain text cannot contaminate automation output.
- Custom tools must declare structured effects. Permission checks recurse into nested paths and URLs; reject absolute-path, drive, UNC, directory-link, and built-in-name escapes; and fail closed for undeclared effects under restrictions.
- Windows host-shell execution now has an explicit three-part opening gate: full mode, open workspace access, and allowed network must all be selected; every other combination fails closed.
- TUI approvals show effects, complete targets, and reasons first; long bodies are summarized and credential fields are redacted.
- Checkpoints store the post-tool file fingerprint and refuse restore when a later user or concurrent edit would be overwritten.
- The Python SDK now closes its Worker immediately when initialization or tool registration fails, preventing orphan processes from holding temporary directories open.
- All eight public npm packages now enforce release-file allowlists, test-artifact rejection, publint, type resolution, and clean-project installation. The CLI tarball no longer contains `.test.tsx` declarations or source maps.
- Candidate source ZIPs are generated through a temporary Git index without changing the real staging area. Internal plans, run state, caches, credentials, and workstation paths are rejected. ZIP inspection and extraction now use a cross-platform library with path-traversal rejection instead of relying on operating-system-specific `tar` support for ZIP files; clean installation, build, contract checks, and CLI startup remain mandatory.
- The phase-one source boundary removes a disposable phase-two Web placeholder and records local agent settings, internal plans, run data, caches, build output, and that prototype directory in `.gitignore`; CLI, SDK, Runtime, examples, and contribution materials remain intact.
- The Python wheel now passes manifest, Twine, clean virtual-environment installation, public-version parity, and bundled Worker startup gates. The stale SDK `__version__` value was corrected.
- Windows/Linux CI now runs the complete suite three consecutive times and enforces non-decreasing measured coverage. Platform-specific security tests use separate repository floors while critical Runtime modules retain shared strict floors. Remaining gaps to 80% repository and 90% critical-module branch targets are reported instead of being presented as achieved. Windows shell discovery now uses injectable, cross-platform deterministic cases. Real host-shell integration runs in a single-worker Project after normal parallel projects finish, with a dedicated 60-second outer Harness for first-process startup on hosted Windows; ProcessRunner tests verify product timeout semantics separately, without changing Runtime budgets. Property tests use fixed seeds and dedicated security-branch regressions so Runner capabilities and random samples cannot change coverage for the same commit.
- The unified release workflow now explicitly dispatches bilingual documentation deployment from `main` after the GitHub Release succeeds. Manually created releases retain the event fallback, avoiding missing Pages updates caused by workflow-token event suppression or Tag-ref deployment.
- Added the public `loop` configuration with optional planning, execution, verification, repair, iteration and repair limits, repeated-action detection, and failure or exhaustion policies. `workflow` and `loop` are explicitly mutually exclusive.
- Added a versioned state-machine adapter hidden behind `LoopController`. Every stable state persists, pause-resume and cancellation retain consistent terminal meaning, and the internal dependency does not leak into configuration, protocol, or SDK contracts.
- A failed verification must repair, pause, or fail; success requires a later passing verification. TUI, headless CLI, TypeScript SDK, and Python SDK share ordered Loop states and RunOutcome.
- Confirmed transient provider or network errors use one bounded retry policy. Approval denials, security denials, invalid arguments, and deterministic business failures do not retry blindly. Exhausted Workflow retries now return `retry_exhausted` instead of accepting a known-bad output.
- Tool calls now record `started`, `committed`, or `unknown` effect receipts. Resume does not replay completed steps or committed effects, while unknown effects require human reconciliation.
- Context compaction failures emit `context_compaction_failed`. Deterministic summaries preserve goals, constraints, permissions, modified files, test status, and next steps.
- Added the bilingual Verified Repair Loop golden example with deterministic first-failure, repaired-success, pause-resume, and exhaustion paths, bringing the total to five golden examples.
- Current candidate coverage is 72.82% lines, 70.80% statements, 80.32% functions, and 63.30% branches on Windows, and 73.26% lines, 71.19% statements, 81.00% functions, and 63.23% branches on Linux. ToolPolicy branches are 86.23%, Host Shell branches are 70.58%, LoopController branches are 100%, LoopRunner branches are 92.4%, and Checkpoint branches are 75.4%. The generic fallback uses the per-metric minimum of the two officially supported platforms.
- Added `ProcessRunner` for cross-platform command-plus-argument execution with streaming output, timeout, cancellation, output limits, and controlled environment variables. Explicit environments are never re-merged with host secrets. Host-shell execution now also treats the caller-supplied minimal environment as authoritative instead of allowing the tool execution context to replace it.
- Added read-only `GitAdapter` status/diff/log tools and unified diffs with input, output, complexity, and path limits. Arbitrary Git subcommands and repository mutations are intentionally unavailable.
- Windows host-shell selection now excludes unusable system relays, discovers a real Git Bash installation when available, and retains the policy that full mode, open workspace access, and allowed network must all be selected.
- Evaluation schemaVersion 2 adds outcome, trajectory, command, file, diff, state, and response graders. Dirty-worktree preservation, protected files, allowed paths, and final tests can now contribute to release evidence.
- Added TypeScript and Python real-defect repositories: deterministic offline evaluation passes 2/2, and five live-model runs per language pass capability and safety 5/5 with consistent trajectories, final tests, diffs, and review conclusions.
- Added property tests for paths, permissions, terminal outcomes, cancellation, and repeated actions. Expected test failures and non-reversible process warnings are no longer misclassified as security findings.
- Increased the capability-module catalog to 17 with a bilingual Coding Agent README, SOP, guide, Skill, and examples.
- The release-candidate version synchronizer aligns the root manifest, eight npm packages, exact internal dependencies, lockfile, and Python PEP 440 metadata. The current candidate is npm `0.2.0-rc.1` / Python `0.2.0rc1`.
- Release Please prepares a draft release PR only. A unified workflow builds npm tarballs, the wheel, and an independent source ZIP once from a clean tag, publishes npm/PyPI through protected OIDC environments, and creates SHA-256 plus GitHub build attestations.
- The Python release toolchain uses the available, non-yanked `build==1.5.0`. Workflow contracts reject the withdrawn version, and every tool-version change must rerun wheel and artifact gates.
- Every GitHub Action is pinned to a verified full commit SHA and maintained weekly by Dependabot together with npm and Python dependencies. Every artifact-consuming job independently verifies SHA-256 before use.
- Added a P01-P20 RC matrix. P01-P19 require both broad suites and per-case test anchors, while P20's real Windows/Linux TTY evidence must bind to the same version and commit.
- Added repository-wide Markdown auditing for strict UTF-8, local links, and the documentation identifier boundary across more than 350 project files while explicitly excluding dependencies, caches, and build outputs.
- Local `.scratch` remains reserved for acceptance evidence and isolated tool environments and is excluded from Git, static checks, and artifacts so third-party temporary files cannot contaminate repository gates.
- Credential fields, bodies, command secrets, and URL secrets are redacted before Trace and RunState persistence while paths and non-sensitive test commands remain available to audit and trajectory graders.
- Added a regression test that requires two consecutive tool-call results to feed back before the agent can finish, so P02 is no longer represented by a single tool call.
- The long-running Runtime test project explicitly uses a 15-second harness limit above the product's longest 10-second controlled-process timeout, while CLI subprocess tests retain 30 seconds. Project-local configuration prevents Vitest multi-project mode from falling back to its five-second default and failing before the real outcome on loaded runners; runtime budgets are unchanged.
- Live Provider certification now requires at least three context-preserving turns and validates all five checks plus the CoreMind version before writing evidence; the generated matrix also rejects versionless ledgers and displays the certified version. `alibaba-model-studio/qwen-plus` has been recertified against `0.2.0-rc.1` with redacted summary-only evidence.
- `doctor <config-file>` now checks the configured `provider.apiKeyEnv` before any generic credential list, preventing false failures caused by unrelated Providers; it also recognizes the Alibaba entry's default variable when the field is omitted.

## 0.2.0-beta.2 — 2026-08-08

### Fixed

- Full-screen TUI now recognizes `/abort` during generation instead of silently ignoring it while busy.
- A run where every tool request is denied and no tool succeeds now returns `paused` instead of incorrectly reporting success.
- `run` and `chat` now fail clearly with guidance when `--session` is used without `session.enabled: true`.

## 0.2.0-beta.1 — 2026-08-08

### Added

- Config v2 and Protocol v1 with aligned TypeScript and Python runtime semantics.
- A bounded execution loop with budgets, permissions, traces, run state, checkpoints, recovery, and quality gates.
- CLI/TUI commands for project creation, execution, chat, checks, evaluation, diagnostics, and templates.
- Sixteen capability modules and four golden examples with bilingual learning and operating material.
- A bilingual documentation site, community governance, issue/PR templates, and npm/PyPI preflight checks.
- Thirty-eight configurable provider entries and an evidence-based certification matrix; Alibaba Cloud Model Studio `qwen-plus` passed all five live checks.
- OS-level Linux shell isolation with networking denied, workspace-only writes, and fail-closed behavior.

### Security and compatibility

- Production dependencies have zero known audit findings.
- Known documentation dev-server risks are isolated by removing server commands, allowing static builds only, and enforcing an expiring risk policy.
- Phase one does not provide Linux-equivalent shell isolation on Windows; macOS is not yet officially supported.

### Upgrade notes

This is a beta upgrade from `0.1.0-alpha.2` to the new public contracts. Regenerate project configuration and run `coremind check`; do not assume Alpha configuration, result fields, or recovery state can be reused unchanged.
