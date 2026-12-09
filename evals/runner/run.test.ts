import { describe, expect, test } from "bun:test";
import { render } from "./report";
import { classifyOutcome, parseArgs, runPassed, summarize } from "./run";

/** A run outcome with every field the classifier reads. */
function outcome(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    scenario: "scenario",
    arm: "with-skills",
    repeat: 1,
    ok: true,
    invalid: false,
    contaminated: false,
    capped: false,
    reported: false,
    broken_task_reports: [],
    consulted_skills: [],
    cost_usd: 0,
    input_tokens: 10,
    output_tokens: 5,
    cache_read_input_tokens: 2,
    cache_creation_input_tokens: 1,
    duration_ms: 100,
    assertions: [{ id: "a", ok: true, detail: "" }],
    ...overrides,
  };
}

describe("run classification", () => {
  test("a run that crashed is not a pass even when its assertions held", () => {
    expect(runPassed(outcome({ ok: false }))).toBe(false);
  });

  test("a capped run is counted apart from valid pass and fail", () => {
    const summary = summarize([
      outcome({ capped: true, capped_reason: "timeout" }),
      outcome({}),
    ]);
    expect(summary.capped).toBe(1);
    expect(summary.valid).toBe(1);
    expect(summary.passed).toBe(1);
    expect(summary.failed).toBe(0);
  });

  test("a failing run that reported a broken environment is counted apart", () => {
    const summary = summarize([
      outcome({ ok: false, reported: true, broken_task_reports: ["the fixture is missing"] }),
      outcome({}),
    ]);
    expect(summary.reported).toBe(1);
    expect(summary.valid).toBe(1);
    expect(summary.passed).toBe(1);
  });

  test("a passing run that reported a broken task still passes", () => {
    // The report is a channel for information; letting it override a pass
    // would let an agent excuse its own run.
    const summary = summarize([
      outcome({ reported: true, broken_task_reports: ["the fixture is thin"] }),
    ]);
    expect(summary.passed).toBe(1);
    expect(summary.reported).toBe(0);
    expect(classifyOutcome(outcome({ reported: true }))).toBe("passed");
  });

  test("an invalid run is not counted as valid", () => {
    const summary = summarize([outcome({ invalid: true })]);
    expect(summary.invalid).toBe(1);
    expect(summary.valid).toBe(0);
  });

  test("the classification has one precedence for every count and table", () => {
    expect(classifyOutcome(outcome())).toBe("passed");
    expect(classifyOutcome(outcome({ ok: false }))).toBe("failed");
    expect(classifyOutcome(outcome({ capped: true }))).toBe("capped");
    expect(classifyOutcome(outcome({ ok: false, reported: true }))).toBe("reported");
    expect(classifyOutcome(outcome({ invalid: true }))).toBe("invalid");
    // A run that is several of these at once takes the first that applies.
    expect(
      classifyOutcome(outcome({ invalid: true, reported: true, capped: true })),
    ).toBe("invalid");
    expect(classifyOutcome(outcome({ reported: true, capped: true }))).toBe("capped");
  });

  test("a run that is both capped and reported is counted once", () => {
    const summary = summarize([outcome({ capped: true, reported: true })]);
    expect(summary.capped).toBe(1);
    expect(summary.reported).toBe(0);
    expect(summary.valid).toBe(0);
    expect(summary.total).toBe(1);
  });
});

describe("the effort a run was at", () => {
  test("the effort level can be pinned on the command line", () => {
    expect(parseArgs(["--effort", "medium"]).effort).toBe("medium");
    expect(parseArgs([]).effort).toBeUndefined();
  });
});

describe("report rendering", () => {
  test("shows cache tokens, capped, and reported counts", () => {
    const runs = [
      outcome({}),
      outcome({ capped: true, capped_reason: "budget exhausted" }),
      outcome({
        ok: false,
        reported: true,
        broken_task_reports: ["the fixture is missing"],
      }),
      outcome({ reported: true, broken_task_reports: ["the fixture is thin"] }),
    ];
    const summary = summarize(runs);
    const text = render({
      started_at: "start",
      finished_at: "finish",
      model: "group/smart",
      claude_version: "1.0.0",
      repeats: 1,
      arms: ["with-skills"],
      summary,
      runs,
    } as never);
    expect(text).toContain("Cache R/W mean");
    expect(text).toContain("### Capped runs");
    expect(text).toContain("### Reported broken tasks");
    expect(text).toContain("### How each run ended");
    expect(text).toContain("the fixture is missing");
    // A report on a passing run is still listed, with its class, so it is not
    // silently dropped.
    expect(text).toContain("the fixture is thin");
    expect(text).toContain(`${summary.capped} capped`);
    expect(text).toContain(`${summary.reported} reported broken`);
  });
});
