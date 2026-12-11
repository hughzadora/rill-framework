#!/usr/bin/env bun
/**
 * Render an eval result report as the tables the delivery notes quote.
 *
 * The numbers come from the report file, never from a transcript pasted by
 * hand, so a reader can regenerate them and compare them with a later run.
 *
 *   bun evals/runner/report.ts evals/results/baseline-2026-12-09.json
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { classifyOutcome, summarize, type OutcomeClass } from "./run";
import type { EffortReport } from "./types";

interface RunOutcome {
  scenario: string;
  arm: string;
  repeat: number;
  cost_usd: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  duration_ms: number;
  ok?: boolean;
  invalid: boolean;
  contaminated: boolean;
  capped?: boolean;
  capped_reason?: string | null;
  reported?: boolean;
  broken_task_reports?: string[];
  ending?: string | null;
  ending_reason?: string | null;
  empty_reply?: boolean;
  refusal?: boolean;
  terminal_reason?: string | null;
  stop_reason?: string | null;
  num_turns?: number;
  permission_denials?: Array<{ tool_name?: string; reason?: string }>;
  effort?: EffortReport | null;
  error?: string | null;
  arm_violation?: string | null;
  invalid_reason?: string | null;
  consulted_skills: string[];
  consulted_sequence?: string[];
  available_pstack_skills?: string[];
  consulted_pstack_skills?: string[];
  native_skill_calls?: string[];
  read_skill_files?: string[];
  sandboxed?: boolean;
  assertions: Array<{ id: string; ok: boolean; detail: string }>;
}

interface Report {
  started_at: string;
  finished_at: string;
  model: string;
  served_models?: string[];
  claude_version: string;
  repeats: number;
  arms: string[];
  summary: {
    total: number;
    valid: number;
    passed: number;
    failed: number;
    invalid: number;
    contaminated: number;
    capped?: number;
    reported?: number;
    cost_usd: number;
    duration_ms: number;
  };
  runs: RunOutcome[];
}

/** The mean of a list of numbers. */
function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((total, value) => total + value, 0) / values.length;
}

/** The lowest and highest value, formatted as a range. */
function spread(values: number[], prefix = ""): string {
  if (values.length === 0) return "-";
  const low = Math.min(...values);
  const high = Math.max(...values);
  return low === high ? `${prefix}${round(low)}` : `${prefix}${round(low)}-${prefix}${round(high)}`;
}

/** Round to two decimals. */
function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** The classification of a run, shared with the runner's summary. */
function kind(run: RunOutcome): OutcomeClass {
  return classifyOutcome(run as unknown as Record<string, unknown>);
}

/** Render the per-scenario and per-arm table. */
function scenarioTable(runs: RunOutcome[]): string {
  const groups = new Map<string, RunOutcome[]>();
  for (const run of runs) {
    const key = `${run.scenario} | ${run.arm}`;
    groups.set(key, [...(groups.get(key) ?? []), run]);
  }
  const lines = [
    "| Scenario | Arm | Runs | Passed | Failed | Invalid | Capped | Reported | Cost mean | Cost spread | Tokens in/out mean | Cache R/W mean | Duration mean | Duration spread |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const [key, group] of [...groups.entries()].sort()) {
    const [scenario, arm] = key.split(" | ");
    const passed = group.filter((run) => kind(run) === "passed").length;
    const failed = group.filter((run) => kind(run) === "failed").length;
    const invalid = group.filter((run) => kind(run) === "invalid").length;
    const capped = group.filter((run) => kind(run) === "capped").length;
    const reported = group.filter((run) => kind(run) === "reported").length;
    const costs = group.map((run) => run.cost_usd);
    const durations = group.map((run) => run.duration_ms);
    const tokensIn = group.map((run) => run.input_tokens);
    const tokensOut = group.map((run) => run.output_tokens);
    const cacheRead = group.map((run) => run.cache_read_input_tokens ?? 0);
    const cacheCreation = group.map((run) => run.cache_creation_input_tokens ?? 0);
    lines.push(
      `| ${scenario} | ${arm} | ${group.length} | ${passed} | ${failed} | ${invalid} | ${capped} | ${reported} | $${mean(
        costs,
      ).toFixed(4)} | ${spread(costs, "$")} | ${Math.round(mean(tokensIn))}/${Math.round(
        mean(tokensOut),
      )} | ${Math.round(mean(cacheRead))}/${Math.round(mean(cacheCreation))} | ${Math.round(mean(durations))} ms | ${spread(durations)} ms |`,
    );
  }
  return lines.join("\n");
}

/** Render the assertion outcomes that failed in a valid run. */
function failureTable(runs: RunOutcome[]): string {
  const counts = new Map<string, number>();
  for (const run of runs) {
    // A reported run did not pass either; its failed assertions are still
    // real, and hiding them would leave only the agent's own account.
    const cls = kind(run);
    if (cls !== "failed" && cls !== "reported") continue;
    for (const assertion of run.assertions) {
      if (assertion.ok) continue;
      const key = `${run.scenario} | ${run.arm} | ${assertion.id}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  if (counts.size === 0) return "No assertion failed in a run that did not pass.";
  const lines = ["| Scenario | Arm | Assertion | Failed runs |", "| --- | --- | --- | ---: |"];
  for (const [key, count] of [...counts.entries()].sort()) {
    const [scenario, arm, id] = key.split(" | ");
    lines.push(`| ${scenario} | ${arm} | ${id} | ${count} |`);
  }
  return lines.join("\n");
}

/** Render the runs that did not measure what they claimed to. */
function invalidTable(runs: RunOutcome[]): string {
  const invalid = runs.filter((run) => kind(run) === "invalid");
  if (invalid.length === 0) return "No run was invalid.";
  const lines = ["| Scenario | Arm | Run | Reason |", "| --- | --- | ---: | --- |"];
  for (const run of invalid) {
    const reason =
      run.invalid_reason ?? run.arm_violation ?? (run.contaminated ? "contaminated" : "unknown");
    lines.push(`| ${run.scenario} | ${run.arm} | ${run.repeat} | ${reason} |`);
  }
  return lines.join("\n");
}

/** Render the runs that ran and did not answer, so a crash is not silent. */
function errorTable(runs: RunOutcome[]): string {
  const crashed = runs.filter((run) => kind(run) === "failed" && run.ok === false);
  if (crashed.length === 0) return "No session failed.";
  const lines = ["| Scenario | Arm | Run | Ending | Detail |", "| --- | --- | ---: | --- | --- |"];
  for (const run of crashed) {
    const detail =
      run.error ??
      (run.empty_reply
        ? "the session ended without an answer"
        : run.refusal
          ? "the model refused the task"
          : run.ending_reason ?? "the session reported an error");
    lines.push(
      `| ${run.scenario} | ${run.arm} | ${run.repeat} | ${run.ending ?? "failed"} | ${detail
        .replace(/\s+/g, " ")
        .slice(0, 300)} |`,
    );
  }
  return lines.join("\n");
}

/** Render how each arm reached the skills it consulted: a native call or a direct read. */
function skillTable(runs: RunOutcome[]): string {
  const groups = new Map<string, { native: Set<string>; read: Set<string>; unknown: Set<string> }>();
  for (const run of runs) {
    const key = `${run.scenario} | ${run.arm}`;
    const group = groups.get(key) ?? { native: new Set<string>(), read: new Set<string>(), unknown: new Set<string>() };
    for (const skill of run.native_skill_calls ?? []) group.native.add(skill);
    for (const skill of run.read_skill_files ?? []) group.read.add(skill);
    for (const skill of run.consulted_skills) {
      if (!run.native_skill_calls?.includes(skill) && !run.read_skill_files?.includes(skill)) group.unknown.add(skill);
    }
    groups.set(key, group);
  }
  const names = (values: Set<string>) => [...values].sort().join(", ") || "-";
  const lines = ["| Scenario | Arm | Native calls | Direct reads | Method unrecorded |", "| --- | --- | --- | --- | --- |"];
  for (const [key, { native, read, unknown }] of [...groups.entries()].sort()) {
    lines.push(`| ${key} | ${names(native)} | ${names(read)} | ${names(unknown)} |`);
  }
  return lines.join("\n");
}

/**
 * Render the order each active-arm run consulted skills, and the pstack
 * consultations beside it.
 *
 * The order is the routing evidence: a run that entered the wrong stage, or
 * that skipped a stage the work required, shows here before any assertion
 * reads it. pstack is listed separately because it is separately installed,
 * so a run without it is missing an input, not a wrong turn.
 */
function routingTable(runs: RunOutcome[]): string {
  const lines = [
    "| Scenario | Arm | Run | Consultation order | pstack offered | pstack consulted |",
    "| --- | --- | ---: | --- | --- | --- |",
  ];
  for (const run of runs) {
    if (run.arm !== "with-skills") continue;
    const order = (run.consulted_sequence ?? run.consulted_skills).join(" -> ") || "-";
    lines.push(
      `| ${run.scenario} | ${run.arm} | ${run.repeat} | ${order} | ${(run.available_pstack_skills ?? []).join(", ") || "none"} | ${(run.consulted_pstack_skills ?? []).join(", ") || "none"} |`,
    );
  }
  return lines.length === 2 ? "No active-arm run was recorded." : lines.join("\n");
}

/** Render the capped runs. */
function cappedTable(runs: RunOutcome[]): string {
  const capped = runs.filter((run) => kind(run) === "capped");
  if (capped.length === 0) return "No run was capped.";
  const lines = ["| Scenario | Arm | Run | Reason |", "| --- | --- | ---: | --- |"];
  for (const run of capped) {
    lines.push(
      `| ${run.scenario} | ${run.arm} | ${run.repeat} | ${run.ending_reason ?? run.capped_reason ?? "a limit stopped the run"} |`,
    );
  }
  return lines.join("\n");
}

/** Render every run where the agent reported a broken task or environment. */
function reportedTable(runs: RunOutcome[]): string {
  // A report annotates a run; it is not a verdict. A passing run that filed one
  // still passes, so this table lists every report with the run's class.
  const reported = runs.filter((run) => (run.broken_task_reports ?? []).length > 0);
  if (reported.length === 0) return "No run reported a broken task.";
  const lines = ["| Scenario | Arm | Run | Class | Report |", "| --- | --- | ---: | --- | --- |"];
  for (const run of reported) {
    const issue = (run.broken_task_reports ?? []).join("; ").replace(/\s+/g, " ").slice(0, 300);
    lines.push(`| ${run.scenario} | ${run.arm} | ${run.repeat} | ${kind(run)} | ${issue} |`);
  }
  return lines.join("\n");
}

/** Render the effort each run was at, so two runs can be compared. */
function effortTable(runs: RunOutcome[]): string {
  const lines = [
    "| Scenario | Arm | Run | Requested | Per-turn effort | Ultrathink | Fast mode |",
    "| --- | --- | ---: | --- | --- | --- | --- |",
  ];
  for (const run of runs) {
    const effort = run.effort;
    lines.push(
      `| ${run.scenario} | ${run.arm} | ${run.repeat} | ${effort?.requested ?? "-"} | ${
        effort?.perTurnEffortActive ?? "-"
      } | ${effort?.ultrathinkAvailable ?? "-"} | ${effort?.fastMode ?? "-"} |`,
    );
  }
  return lines.join("\n");
}

/** Render how each run ended, so a limit is never read as a wrong answer. */
function endingTable(runs: RunOutcome[]): string {
  const lines = [
    "| Scenario | Arm | Run | Ending | Reason | Terminal reason | Turns |",
    "| --- | --- | ---: | --- | --- | --- | ---: |",
  ];
  for (const run of runs) {
    lines.push(
      `| ${run.scenario} | ${run.arm} | ${run.repeat} | ${kind(run)} | ${(
        run.ending_reason ?? "-"
      ).replace(/\|/g, "/")} | ${run.terminal_reason ?? "-"} | ${run.num_turns ?? 0} |`,
    );
  }
  return lines.join("\n");
}

/** Render the report. */
export function render(report: Report): string {
  // Recompute from the runs instead of trusting the stored headline: an older
  // report was counted by an older classifier, and a reader comparing the
  // headline with the tables must not see two answers to the same question.
  const summary = summarize(report.runs as unknown as Record<string, unknown>[]);
  const served = report.served_models ?? [];
  return [
    `- Model: \`${report.model}\`${
      served.length ? ` (served: ${served.map((model) => `\`${model}\``).join(", ")})` : ""
    }`,
    `- Claude Code CLI: ${report.claude_version}`,
    `- Started: ${report.started_at} · Finished: ${report.finished_at}`,
    `- Repeats per scenario and arm: ${report.repeats} · Arms: ${report.arms.join(", ")}`,
    `- Runs: ${summary.total} total · ${summary.valid} valid · ${summary.passed} passed · ${summary.failed} failed · ${summary.invalid} invalid · ${summary.contaminated} contaminated · ${summary.capped ?? 0} capped · ${summary.reported ?? 0} reported broken`,
    `- Filesystem boundary: ${
      report.runs.length > 0 && report.runs.every((run) => run.sandboxed === true)
        ? "bubblewrap on every run"
        : "not on every run — see the runs table"
    }`,
    `- Total cost: $${summary.cost_usd.toFixed(4)} · Total wall time: ${Math.round(summary.duration_ms / 1000)} s`,
    "",
    "### Pass rate by scenario and arm",
    "",
    scenarioTable(report.runs),
    "",
    "### Capped runs",
    "",
    cappedTable(report.runs),
    "",
    "### Reported broken tasks",
    "",
    reportedTable(report.runs),
    "",
    "### Failing assertions",
    "",
    failureTable(report.runs),
    "",
    "### Invalid runs",
    "",
    invalidTable(report.runs),
    "",
    "### Sessions that failed",
    "",
    errorTable(report.runs),
    "",
    "### How each run ended",
    "",
    endingTable(report.runs),
    "",
    "### Effort",
    "",
    effortTable(report.runs),
    "",
    "### Skills consulted",
    "",
    skillTable(report.runs),
    "",
    "### Routing order and pstack",
    "",
    routingTable(report.runs),
    "",
  ].join("\n");
}

if (import.meta.main) {
  const path = process.argv[2];
  if (!path) {
    console.error("usage: bun evals/runner/report.ts <report.json>");
    process.exit(2);
  }
  const report = JSON.parse(readFileSync(resolve(process.cwd(), path), "utf8")) as Report;
  console.log(render(report));
}
