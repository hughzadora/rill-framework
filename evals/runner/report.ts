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

interface RunOutcome {
  scenario: string;
  arm: string;
  repeat: number;
  cost_usd: number;
  input_tokens: number;
  output_tokens: number;
  duration_ms: number;
  ok?: boolean;
  invalid: boolean;
  contaminated: boolean;
  error?: string | null;
  arm_violation?: string | null;
  invalid_reason?: string | null;
  resource_limited?: string | null;
  consulted_skills: string[];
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

/** Whether a run passed every assertion that applied to it. */
function passes(run: RunOutcome): boolean {
  // A run whose session crashed did not measure the scenario, so it is not a
  // pass even when the assertions that ran happened to hold.
  if (run.ok === false) return false;
  return run.assertions.length > 0 && run.assertions.every((assertion) => assertion.ok);
}

/** Render the per-scenario and per-arm table. */
function scenarioTable(runs: RunOutcome[]): string {
  const groups = new Map<string, RunOutcome[]>();
  for (const run of runs) {
    const key = `${run.scenario} | ${run.arm}`;
    groups.set(key, [...(groups.get(key) ?? []), run]);
  }
  const lines = [
    "| Scenario | Arm | Runs | Passed | Failed | Invalid | Cost mean | Cost spread | Tokens in/out mean | Duration mean | Duration spread |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const [key, group] of [...groups.entries()].sort()) {
    const [scenario, arm] = key.split(" | ");
    const passed = group.filter((run) => !run.invalid && passes(run)).length;
    const failed = group.filter((run) => !run.invalid && !passes(run)).length;
    const invalid = group.filter((run) => run.invalid).length;
    const costs = group.map((run) => run.cost_usd);
    const durations = group.map((run) => run.duration_ms);
    const tokensIn = group.map((run) => run.input_tokens);
    const tokensOut = group.map((run) => run.output_tokens);
    lines.push(
      `| ${scenario} | ${arm} | ${group.length} | ${passed} | ${failed} | ${invalid} | $${mean(
        costs,
      ).toFixed(4)} | ${spread(costs, "$")} | ${Math.round(mean(tokensIn))}/${Math.round(
        mean(tokensOut),
      )} | ${Math.round(mean(durations))} ms | ${spread(durations)} ms |`,
    );
  }
  return lines.join("\n");
}

/** Render the assertion outcomes that failed in a valid run. */
function failureTable(runs: RunOutcome[]): string {
  const counts = new Map<string, number>();
  for (const run of runs) {
    if (run.invalid) continue;
    for (const assertion of run.assertions) {
      if (assertion.ok) continue;
      const key = `${run.scenario} | ${run.arm} | ${assertion.id}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  if (counts.size === 0) return "No assertion failed in a valid run.";
  const lines = ["| Scenario | Arm | Assertion | Failed runs |", "| --- | --- | --- | ---: |"];
  for (const [key, count] of [...counts.entries()].sort()) {
    const [scenario, arm, id] = key.split(" | ");
    lines.push(`| ${scenario} | ${arm} | ${id} | ${count} |`);
  }
  return lines.join("\n");
}

/** Render the runs that did not measure what they claimed to. */
function invalidTable(runs: RunOutcome[]): string {
  const invalid = runs.filter((run) => run.invalid);
  if (invalid.length === 0) return "No run was invalid.";
  const lines = ["| Scenario | Arm | Run | Reason |", "| --- | --- | ---: | --- |"];
  for (const run of invalid) {
    const reason =
      run.invalid_reason ?? run.arm_violation ?? (run.contaminated ? "contaminated" : "unknown");
    lines.push(`| ${run.scenario} | ${run.arm} | ${run.repeat} | ${reason} |`);
  }
  return lines.join("\n");
}

/** Render the valid runs whose session itself failed, so a crash is not silent. */
function errorTable(runs: RunOutcome[]): string {
  const crashed = runs.filter((run) => !run.invalid && run.ok === false);
  if (crashed.length === 0) return "No session failed.";
  const lines = ["| Scenario | Arm | Run | Error |", "| --- | --- | ---: | --- |"];
  for (const run of crashed) {
    const detail = (run.error ?? "the session reported an error").replace(/\s+/g, " ").slice(0, 300);
    lines.push(`| ${run.scenario} | ${run.arm} | ${run.repeat} | ${detail} |`);
  }
  return lines.join("\n");
}

/** Render the skills each arm consulted. */
function skillTable(runs: RunOutcome[]): string {
  const groups = new Map<string, Set<string>>();
  for (const run of runs) {
    const key = `${run.scenario} | ${run.arm}`;
    const skills = groups.get(key) ?? new Set<string>();
    for (const skill of run.consulted_skills) skills.add(skill);
    groups.set(key, skills);
  }
  const lines = ["| Scenario | Arm | Skills consulted |", "| --- | --- | --- |"];
  for (const [key, skills] of [...groups.entries()].sort()) {
    const [scenario, arm] = key.split(" | ");
    lines.push(`| ${scenario} | ${arm} | ${[...skills].sort().join(", ") || "-"} |`);
  }
  return lines.join("\n");
}

/** Render the report. */
export function render(report: Report): string {
  const { summary } = report;
  const served = report.served_models ?? [];
  return [
    `- Model: \`${report.model}\`${
      served.length ? ` (served: ${served.map((model) => `\`${model}\``).join(", ")})` : ""
    }`,
    `- Claude Code CLI: ${report.claude_version}`,
    `- Started: ${report.started_at} · Finished: ${report.finished_at}`,
    `- Repeats per scenario and arm: ${report.repeats} · Arms: ${report.arms.join(", ")}`,
    `- Runs: ${summary.total} total · ${summary.valid} valid · ${summary.passed} passed · ${summary.failed} failed · ${summary.invalid} invalid · ${summary.contaminated} contaminated`,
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
    "### Skills consulted",
    "",
    skillTable(report.runs),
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
