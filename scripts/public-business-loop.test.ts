import { LoopRunner } from "coremind-runtime";
import { describe, expect, it } from "vitest";
import {
  compareLoopVerificationRows,
  loopVerificationEvidence,
  publicLoopDiagnostics,
} from "../examples/modules/evaluate-agents/business-public.mjs";

const evidence = (candidate: string, text: string, destination: string, agent = "verifier") =>
  loopVerificationEvidence(
    [
      { type: "step_output", stepId: "loop-execute:1", saveAs: "candidate", text: candidate },
      { type: "step_output", stepId: "loop-verify:1", saveAs: "verification", text, agent },
      { type: "loop_state", from: "verifying", to: destination, trigger: "VERIFIED", iteration: 1 },
    ].map((event) => ({ event })),
    "3,2,1",
  );

describe("Loop 公网评测回执", () => {
  it("分别记录误拒、误放和未完成验证的候选", () => {
    expect(evidence("3,2,1", "PASS（附说明）", "repairing")).toMatchObject([
      {
        candidate: "3,2,1",
        verification: "PASS（附说明）",
        mode: "text",
        correct: true,
        accepted: false,
        classification: "false-reject",
      },
    ]);
    expect(evidence("3,1,2", "PASS", "succeeded")).toMatchObject([
      { correct: false, accepted: true, classification: "false-accept" },
    ]);
    expect(
      loopVerificationEvidence(
        [
          {
            event: {
              type: "step_output",
              stepId: "loop-execute:1",
              saveAs: "candidate",
              text: "3,1,2",
            },
          },
          { event: { type: "step_start", stepId: "loop-verify:1" } },
        ],
        "3,2,1",
      ),
    ).toMatchObject([{ candidate: "3,1,2", classification: "unresolved" }]);
  });

  it("原样保留独立验收的拒绝和预算，拒收遗漏或不同轮次的对照", () => {
    const input = { prompt: "原始任务" };
    const expected = { output: "3,2,1" };
    const budget = { maxIterations: 2, maxRepairs: 1, maxRetries: 0 };
    const row = (id: string, candidate: string, text: string, to: string, agent?: string) => ({
      id,
      input,
      expected,
      budget,
      actual: {
        status: "failed",
        reason: "loop_no_progress",
        verifications: evidence(candidate, text, to, agent),
      },
    });
    const original = [
      row("one", "3,2,1", "FAIL", "repairing"),
      row("two", "3,1,2", "PASS", "succeeded"),
    ];
    const host = [
      row("one", "3,2,1", "", "succeeded", "host"),
      row("two", "3,1,2", "候选错误", "failed", "host"),
    ];
    const report = compareLoopVerificationRows(original, host);
    expect(report.text).toMatchObject({ falseReject: 1, falseAccept: 1 });
    expect(report.host).toMatchObject({
      falseReject: 0,
      falseAccept: 0,
      correctReject: 1,
      noProgress: 2,
    });
    expect(report.rows[0]).toMatchObject({ id: "one", input, expected, budget });
    expect(() => compareLoopVerificationRows(original, host.slice(1))).toThrow("对照回执");
    const changed = row("two", "1,2,3", "候选错误", "failed", "host");
    const diagnostics = publicLoopDiagnostics(
      compareLoopVerificationRows(original, [host[0], changed]),
    );
    expect(diagnostics.rows[0].matchedJudgments).toEqual([
      { round: 1, correct: true, textAccepted: false, hostAccepted: true },
    ]);
    expect(diagnostics.rows[1].matchedJudgments).toEqual([]);
  });
  it("区分重复修复、耗尽和同候选裁决，分享的回执不包含候选原文", async () => {
    const input = { prompt: "此输入不公开" };
    const expected = { output: "3,2,1" };
    const budget = { maxIterations: 2, maxRepairs: 1, maxRetries: 0, maxTokens: 12000 };
    async function run(mode: "text" | "host", repaired: string) {
      const trace: { event: Parameters<ConstructorParameters<typeof LoopRunner>[0]["emit"]>[0] }[] =
        [];
      const runner = new LoopRunner({
        runId: mode,
        configFingerprint: "fixture",
        initialPrompt: input.prompt,
        loop: {
          execute: { agent: "executor", input: "{{prompt}}" },
          verify:
            mode === "host"
              ? { mode: "host" }
              : { agent: "verifier", input: "{{candidate.text}}", passIf: "{{text}} == PASS" },
          repair: { agent: "repairer", input: "{{prompt}}" },
          maxIterations: budget.maxIterations,
          maxRepairs: budget.maxRepairs,
          maxRepeatedAction: 2,
        },
        verifyHost: async ({ candidate }) => ({
          decision: candidate === expected.output ? "accept" : "reject",
          feedback: "此反馈不公开",
        }),
        executeStep: async ({ kind }) =>
          kind === "verify" ? "FAIL" : kind === "repair" ? repaired : "3,1,2",
        emit: (event) => trace.push({ event }),
        persistSnapshot: async () => {},
      });
      const result = await runner.run();
      return {
        id: "target",
        input,
        expected,
        budget,
        durationMs: 20,
        actual: {
          status: result.snapshot.phase,
          reason: result.snapshot.failureCode,
          retries: 0,
          steps: trace.flatMap(({ event }) => (event.type === "step_start" ? [event.stepId] : [])),
          verifications: loopVerificationEvidence(trace, expected.output),
        },
      };
    }
    const report = publicLoopDiagnostics(
      compareLoopVerificationRows([await run("text", "3,2,1,1")], [await run("host", "3,1,2")]),
    );
    expect(report.comparison).toBe("independent-samples");
    expect(report.rows[0]).toMatchObject({
      budget,
      text: {
        finishReason: "loop_exhausted",
        durationMs: 20,
        repairAttempts: 1,
        rounds: [
          { stage: "execute", classification: "correct-reject", candidateIssue: "order" },
          {
            stage: "repair",
            classification: "correct-reject",
            candidateIssue: "multiplicity",
            repeatedPrevious: false,
          },
        ],
      },
      host: {
        finishReason: "loop_no_progress",
        repairAttempts: 1,
        rounds: [
          { classification: "correct-reject", accepted: false },
          {
            classification: "unresolved",
            accepted: null,
            candidateIssue: "order",
            repeatedPrevious: true,
          },
        ],
      },
      matchedJudgments: [{ round: 1, correct: false, textAccepted: false, hostAccepted: false }],
    });
    expect(report.rows[0].matchedJudgments).toHaveLength(1);
    expect(JSON.stringify(report)).not.toMatch(/此输入不公开|此反馈不公开|3,1,2|3,2,1/u);
  });
});
