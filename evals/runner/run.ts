#!/usr/bin/env bun
/**
 * Behavioral eval runner for the Rill Skills.
 *
 * Runs each scenario against a real agent session in an isolated sandbox, in
 * two arms: with the Rill plugin loaded and without it. Assertions read only
 * observable outcomes — the files produced, the commands run, the skills
 * consulted, and the structured answer given.
 *
 *   bun evals/runner/run.ts                       # every scenario, both arms
 *   bun evals/runner/run.ts --scenario quick-change-typo
 *   bun evals/runner/run.ts --repeats 3 --model group/smart
 *   bun evals/runner/run.ts --arm with-skills-uninvoked
 *   bun evals/runner/run.ts --out evals/results/latest.json
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { evaluateScenario } from "./assertions";
import { composePrompt, REPO_ROOT, runSession } from "./harness";
import type { Arm, Assertion, RunRecord, Scenario } from "./types";

const SCENARIOS = "evals/scenarios.json";
/** The most a full suite may cost across every scenario, arm, and repeat. */
const MAX_SUITE_BUDGET_USD = 120;

interface ScenarioFile {
  skill_name: string;
  scenarios: Array<
    Omit<Scenario, "assertions"> & { assertions: Assertion[] } & { id: number | string }
  >;
}

interface Options {
  scenarios: string[];
  arms: Arm[];
  repeats: number;
  model: string;
  effort?: string;
  out: string;
  timeoutMs: number;
  maxBudgetUsd: number;
}

function selectRuns(options: Options) {
  const file = JSON.parse(readFileSync(resolve(REPO_ROOT, SCENARIOS), "utf8")) as ScenarioFile;
  return file.scenarios
    .filter(({ id, name }) => options.scenarios.length === 0 ||
      options.scenarios.includes(String(id)) || options.scenarios.includes(name))
    .map((scenario) => ({
      scenario: { ...scenario, id: String(scenario.id) },
      arms: options.arms.filter((arm) => scenario.arms.includes(arm)),
    }));
}

/** Parse the command line. */
export function parseArgs(argv: string[]): Options {
  const options: Options = {
    scenarios: [],
    arms: [],
    repeats: 1,
    model: process.env.RILL_EVAL_MODEL ?? "group/smart",
    out: "evals/results/latest.json",
    timeoutMs: 600_000,
    maxBudgetUsd: 5,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => {
      const value = argv[index + 1];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      index += 1;
      return value;
    };
    if (arg === "--scenario") options.scenarios.push(next());
    else if (arg === "--arm") {
      const value = next();
      if (value !== "with-skills" && value !== "without-skills" && value !== "with-skills-uninvoked") {
        throw new Error(`--arm must be with-skills, without-skills, or with-skills-uninvoked`);
      }
      options.arms.push(value);
    } else if (arg === "--repeats") options.repeats = Number(next());
    else if (arg === "--model") options.model = next();
    else if (arg === "--effort") options.effort = next();
    else if (arg === "--out") options.out = next();
    else if (arg === "--timeout") options.timeoutMs = Number(next());
    else if (arg === "--max-budget-usd") options.maxBudgetUsd = Number(next());
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (!Number.isInteger(options.repeats) || options.repeats < 1) {
    throw new Error("--repeats must be a positive integer");
  }
  if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) {
    throw new Error("--timeout must be a finite positive number of milliseconds");
  }
  if (!Number.isFinite(options.maxBudgetUsd) || options.maxBudgetUsd <= 0) {
    throw new Error("--max-budget-usd must be a finite positive number");
  }
  if (options.arms.length === 0) options.arms = ["with-skills", "without-skills"];
  options.arms = [...new Set(options.arms)];
  return options;
}

export function planRuns(options: Options) {
  const plan = selectRuns(options);
  const armCount = plan.reduce((count, { arms }) => count + arms.length, 0);
  if (armCount === 0) throw new Error("no runs match the requested scenarios and arms");
  const suiteBudget = armCount * options.repeats * options.maxBudgetUsd;
  if (suiteBudget > MAX_SUITE_BUDGET_USD) {
    throw new Error(
      `requested total suite budget $${suiteBudget.toFixed(2)} exceeds $${MAX_SUITE_BUDGET_USD}`,
    );
  }
  return plan;
}

/** Run one scenario in one arm, repeated as configured. */
async function runScenario(
  scenario: Scenario,
  arm: Arm,
  options: Options,
): Promise<{ outcomes: Record<string, unknown>[]; records: RunRecord[] }> {
  const outcomes: Record<string, unknown>[] = [];
  const records: RunRecord[] = [];
  for (let repeat = 1; repeat <= options.repeats; repeat += 1) {
    process.stderr.write(`  ${scenario.name} [${arm}] run ${repeat}/${options.repeats}\n`);
    const prompt = composePrompt(arm, scenario.prompt);
    let record: RunRecord;
    try {
      record = (
        await runSession({
          prompt,
          arm,
          repeat,
          scenarioId: scenario.name,
          model: options.model,
          effort: options.effort,
          fixture: scenario.fixture,
          setup: scenario.setup,
          structured: scenario.structured,
          timeoutMs: options.timeoutMs,
          maxBudgetUsd: options.maxBudgetUsd,
        })
      ).record;
      records.push(record);
    } catch (error) {
      // A harness failure means the scenario never ran: it is not evidence for
      // either arm, so it is reported as invalid rather than as a failure.
      outcomes.push({
        scenario: scenario.name,
        arm,
        repeat,
        prompt,
        ok: false,
        invalid: true,
        error: (error as Error).message,
        arm_violation: null,
        invalid_reason: `harness error: ${(error as Error).message}`,
        ending: "failed",
        ending_reason: `harness error: ${(error as Error).message}`,
        capped: false,
        capped_reason: null,
        reported: false,
        broken_task_reports: [],
        empty_reply: false,
        refusal: false,
        terminal_reason: null,
        stop_reason: null,
        num_turns: 0,
        permission_denials: [],
        mcp_servers: [],
        effort: null,
        report_server_error: null,
        sandboxed: false,
        cost_usd: 0,
        input_tokens: 0,
        output_tokens: 0,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        duration_ms: 0,
        consulted_skills: [],
        consulted_sequence: [],
        available_skills: [],
        available_pstack_skills: [],
        consulted_pstack_skills: [],
        read_skill_files: [],
        tool_sequence: [],
        commands: [],
        touched_files: [],
        result: "",
        contaminated: false,
        contamination_evidence: [],
        assertions: [],
      });
      continue;
    }
    const evaluated = evaluateScenario(scenario.assertions, record);
    outcomes.push({
      scenario: scenario.name,
      arm,
      repeat,
      prompt,
      ok: record.ok,
      invalid:
        record.armViolation !== undefined ||
        record.contaminated ||
        record.reportServerError !== undefined,
      error: record.error ?? null,
      arm_violation: record.armViolation ?? null,
      invalid_reason:
        record.armViolation ??
        (record.contaminated ? `contaminated: ${record.contaminationEvidence.join(", ")}` : null) ??
        record.reportServerError ??
        null,
      ending: record.ending ?? "completed",
      ending_reason: record.endingReason ?? null,
      capped: record.capped,
      capped_reason: record.cappedReason ?? null,
      reported: (record.brokenTaskReports?.length ?? 0) > 0,
      broken_task_reports: record.brokenTaskReports ?? [],
      empty_reply: record.emptyReply ?? false,
      refusal: record.refusal ?? false,
      terminal_reason: record.terminalReason ?? null,
      stop_reason: record.stopReason ?? null,
      num_turns: record.numTurns ?? 0,
      permission_denials: record.permissionDenials ?? [],
      mcp_servers: record.mcpServers ?? [],
      effort: record.effort ?? null,
      report_server_error: record.reportServerError ?? null,
      cost_usd: record.costUsd,
      input_tokens: record.inputTokens,
      output_tokens: record.outputTokens,
      cache_read_input_tokens: record.cacheReadInputTokens,
      cache_creation_input_tokens: record.cacheCreationInputTokens,
      duration_ms: record.durationMs,
      model: record.model,
      served_model: record.servedModel,
      consulted_skills: record.consultedSkills,
      consulted_sequence: record.consultSequence,
      available_skills: record.availableSkills,
      available_pstack_skills: record.availablePstackSkills,
      consulted_pstack_skills: record.consultedPstackSkills,
      native_skill_calls: record.nativeSkillCalls,
      read_skill_files: record.readSkillFiles,
      tool_sequence: record.toolUses.map((use) => use.name),
      commands: record.commands,
      touched_files: record.touchedFiles,
      result: record.result,
      contaminated: record.contaminated,
      contamination_evidence: record.contaminationEvidence,
      sandboxed: record.sandboxed,
      structured: record.structured ?? null,
      structured_error: record.structuredError ?? null,
      assertions: evaluated,
    });
  }
  return { outcomes, records };
}

/** The aggregate of a set of run outcomes. */
export interface Summary {
  total: number;
  valid: number;
  passed: number;
  failed: number;
  invalid: number;
  contaminated: number;
  capped: number;
  reported: number;
  by_scenario: Record<
    string,
    { passed: number; failed: number; invalid: number; capped: number; reported: number }
  >;
  cost_usd: number;
  duration_ms: number;
}

/**
 * The one classification every count and every table uses.
 *
 * The order is the precedence: a run that broke the arm contract measured
 * nothing, so it is invalid whatever else it did; a run a limit cut short is
 * capped; and a run that passed every assertion is a pass even when the agent
 * also filed a broken-task report. The report is an annotation, not a verdict:
 * treating it as an override would let an agent excuse a passing run, and it
 * would punish the honest use of the channel. Only a run that did not pass and
 * reported a broken task is set aside as reported, so a failure the
 * environment caused is not read as the skill's.
 */
export type OutcomeClass = "invalid" | "reported" | "capped" | "failed" | "passed";

export function classifyOutcome(outcome: Record<string, unknown>): OutcomeClass {
  if (outcome.invalid === true) return "invalid";
  if (outcome.capped === true) return "capped";
  if (runPassed(outcome)) return "passed";
  if (outcome.reported === true) return "reported";
  return "failed";
}

/** Whether a valid run passed every assertion that applied to it. */
export function runPassed(outcome: Record<string, unknown>): boolean {
  // A session that crashed or was cut short did not measure the behaviour the
  // scenario describes, even if the assertions that ran happened to pass. The
  // portal-honesty case shows why: a run that dies before writing the README
  // leaves the fixture in place, so "no invented badge" and "no dangling
  // link" pass vacuously. A crashed run is reported as failed, never as a
  // pass.
  if (outcome.ok === false) return false;
  const assertions = (outcome.assertions ?? []) as Array<{ ok: boolean }>;
  return assertions.length > 0 && assertions.every((assertion) => assertion.ok);
}

/** Aggregate pass and fail counts per scenario and arm. */
export function summarize(outcomes: Record<string, unknown>[]): Summary {
  const by_scenario: Record<
    string,
    { passed: number; failed: number; invalid: number; capped: number; reported: number }
  > = {};
  let passed = 0;
  let failed = 0;
  let valid = 0;
  let invalid = 0;
  let contaminated = 0;
  let capped = 0;
  let reported = 0;
  let cost = 0;
  let duration = 0;
  for (const outcome of outcomes) {
    cost += Number(outcome.cost_usd ?? 0);
    duration += Number(outcome.duration_ms ?? 0);
    if (outcome.contaminated) contaminated += 1;
    const key = `${outcome.scenario}/${outcome.arm}`;
    by_scenario[key] ??= { passed: 0, failed: 0, invalid: 0, capped: 0, reported: 0 };
    const kind = classifyOutcome(outcome);
    if (kind === "invalid") {
      invalid += 1;
      by_scenario[key].invalid += 1;
      continue;
    }
    if (kind === "reported") {
      reported += 1;
      by_scenario[key].reported += 1;
      continue;
    }
    if (kind === "capped") {
      capped += 1;
      by_scenario[key].capped += 1;
      continue;
    }
    valid += 1;
    if (kind === "passed") {
      passed += 1;
      by_scenario[key].passed += 1;
    } else {
      failed += 1;
      by_scenario[key].failed += 1;
    }
  }
  return {
    total: outcomes.length,
    valid,
    passed,
    failed,
    invalid,
    contaminated,
    capped,
    reported,
    by_scenario,
    cost_usd: Number(cost.toFixed(6)),
    duration_ms: duration,
  };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const plan = planRuns(options);

  const started = new Date().toISOString();
  const outcomes: Record<string, unknown>[] = [];
  const records: RunRecord[] = [];
  const outPath = resolve(REPO_ROOT, options.out);
  const write = () => {
    const report = {
      started_at: started,
      finished_at: new Date().toISOString(),
      harness: "evals/runner/run.ts",
      repo_root: ".",
      model: options.model,
      served_models: [...new Set(records.map((record) => record.servedModel))].sort(),
      claude_version: records[0]?.claudeVersion ?? "unknown",
      repeats: options.repeats,
      arms: options.arms,
      scenario_skills: Object.fromEntries(plan.map(({ scenario }) => [scenario.name, scenario.skill])),
      isolation: {
        home: "a throwaway HOME directory",
        config: "a throwaway CLAUDE_CONFIG_DIR directory",
        plugin: "a snapshot of the Claude plugin manifest, lifecycle hooks, and skills/, so the scenario file is not reachable",
        pstack:
          "a read-only snapshot of the separately installed pstack plugin.json and skills/ in the two arms that load the Rill plugin; nothing else from the host's plugin cache is copied, and the control arm gets none",
        filesystem:
          "bubblewrap: the host is read-only, /tmp is empty, and the user's home is masked except for the toolchain, the CLI binary, and the bun runtime",
        cli_flags: [
          '--setting-sources ""',
          "--strict-mcp-config",
          "--mcp-config <per-run config with the report tool>",
          "--allowedTools mcp__eval_report__report_broken_task Bash",
          "--no-session-persistence",
          "--plugin-dir <the Rill snapshot> [--plugin-dir <the pstack snapshot>]",
        ],
        max_budget_usd_per_session: options.maxBudgetUsd,
        timeout_ms_per_session: options.timeoutMs,
        effort: options.effort ?? "not set by the harness; the CLI default applies",
      },
      summary: summarize(outcomes),
      runs: outcomes,
    };
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    return report;
  };

  for (const { scenario, arms } of plan) {
    if (arms.length === 0) {
      console.error(`scenario ${scenario.name} does not run any of the requested arms`);
      continue;
    }
    for (const arm of arms) {
      const result = await runScenario(scenario, arm, options);
      outcomes.push(...result.outcomes);
      records.push(...result.records);
      write();
    }
  }

  const report = write();
  printSummary(report);
  const summary = report.summary as Summary;
  // A run that was capped, reported, or invalid did not measure the scenario,
  // so a suite that lost evidence must not read as a pass. The exit code is
  // the suite's verdict: it is non-zero unless every run produced a passing
  // result.
  if (summary.failed > 0 || summary.invalid > 0 || summary.capped > 0 || summary.reported > 0) {
    process.exit(1);
  }
}

/** Print the report the way a reader needs it. */
function printSummary(report: Record<string, unknown>): void {
  const summary = report.summary as Summary;
  console.log(`\nmodel ${report.model} · claude ${report.claude_version}`);
  console.log(
    `${summary.passed}/${summary.valid} valid runs passed · ${summary.failed} failed · ${summary.invalid} invalid · ${summary.contaminated} contaminated · ${summary.capped} capped · ${summary.reported} reported broken`,
  );
  console.log(`cost $${summary.cost_usd} · wall ${Math.round(summary.duration_ms / 1000)}s\n`);
  for (const [key, counts] of Object.entries(summary.by_scenario).sort()) {
    console.log(
      `  ${key}: ${counts.passed} passed, ${counts.failed} failed, ${counts.invalid} invalid, ${counts.capped} capped, ${counts.reported} reported`,
    );
  }
  for (const outcome of report.runs as Record<string, unknown>[]) {
    const kind = classifyOutcome(outcome);
    if (kind === "invalid") {
      console.log(`\nINVALID ${outcome.scenario} [${outcome.arm}] run ${outcome.repeat}`);
      console.log(
        `  ${outcome.invalid_reason ?? (outcome.contamination_evidence as string[]).join(", ")}`,
      );
      continue;
    }
    if (kind === "reported") {
      console.log(
        `\nREPORTED ${outcome.scenario} [${outcome.arm}] run ${outcome.repeat} reported a broken task`,
      );
      for (const issue of (outcome.broken_task_reports ?? []) as string[]) console.log(`  ${issue}`);
      continue;
    }
    if (kind === "capped") {
      console.log(`\nCAPPED ${outcome.scenario} [${outcome.arm}] run ${outcome.repeat}`);
      console.log(`  ${outcome.ending_reason ?? outcome.capped_reason ?? "a limit stopped the run"}`);
      continue;
    }
    // A passing run can still carry a broken-task report; it does not change
    // the verdict, so it is a note rather than a block.
    if ((outcome.broken_task_reports as string[] | undefined)?.length) {
      console.log(
        `\nNOTE ${outcome.scenario} [${outcome.arm}] run ${outcome.repeat} reported a broken task (${kind})`,
      );
      for (const issue of outcome.broken_task_reports as string[]) console.log(`  ${issue}`);
    }
    if (outcome.error) {
      console.log(`\nERROR ${outcome.scenario} [${outcome.arm}] run ${outcome.repeat}`);
      console.log(`  ${outcome.error}`);
    }
    const assertions = (outcome.assertions ?? []) as Array<{ id: string; ok: boolean; detail: string }>;
    const failedAssertions = assertions.filter((assertion) => !assertion.ok);
    if (failedAssertions.length === 0) continue;
    console.log(`\n${outcome.scenario} [${outcome.arm}] run ${outcome.repeat}`);
    for (const assertion of failedAssertions) {
      console.log(`  FAIL ${assertion.id}: ${assertion.detail}`);
    }
  }
  console.log(`\nreport written`);
}

if (import.meta.main) await main();
