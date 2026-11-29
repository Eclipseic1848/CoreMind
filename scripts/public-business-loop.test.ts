import { describe, expect, it } from "vitest";
import {
  compareLoopVerificationRows,
  loopVerificationEvidence,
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
  });
});
