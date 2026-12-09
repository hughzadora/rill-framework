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
  out: string;
  timeoutMs: number;
  maxBudgetUsd: number;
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
  const scenarioCount = argv.filter((arg) => arg === "--scenario").length || 6;
  const armCount = options.arms.length || 2;
  const suiteBudget = scenarioCount * armCount * options.repeats * options.maxBudgetUsd;
  if (suiteBudget > MAX_SUITE_BUDGET_USD) {
    throw new Error(
      `requested total suite budget $${suiteBudget.toFixed(2)} exceeds $${MAX_SUITE_BUDGET_USD}`,
    );
  }
  if (options.arms.length === 0) options.arms = ["with-skills", "without-skills"];
  options.arms = [...new Set(options.arms)];
  return options;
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
    const prompt = composePrompt(arm, scenario.prompt, scenario.skill);
    let record: RunRecord;
    try {
      record = (
        await runSession({
          prompt,
          arm,
          repeat,
          scenarioId: scenario.name,
          model: options.model,
          skill: scenario.skill,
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
        resource_limited: null,
        sandboxed: false,
        cost_usd: 0,
        input_tokens: 0,
        output_tokens: 0,
        duration_ms: 0,
        consulted_skills: [],
        available_skills: [],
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
        record.resourceLimited !== undefined,
      error: record.error ?? null,
      arm_violation: record.armViolation ?? null,
      invalid_reason:
        record.armViolation ??
        (record.contaminated ? `contaminated: ${record.contaminationEvidence.join(", ")}` : null) ??
        record.resourceLimited ??
        null,
      cost_usd: record.costUsd,
      input_tokens: record.inputTokens,
      output_tokens: record.outputTokens,
      duration_ms: record.durationMs,
      model: record.model,
      served_model: record.servedModel,
      consulted_skills: record.consultedSkills,
      available_skills: record.availableSkills,
      read_skill_files: record.readSkillFiles,
      tool_sequence: record.toolUses.map((use) => use.name),
      commands: record.commands,
      touched_files: record.touchedFiles,
      result: record.result,
      contaminated: record.contaminated,
      contamination_evidence: record.contaminationEvidence,
      resource_limited: record.resourceLimited ?? null,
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
  by_scenario: Record<string, { passed: number; failed: number; invalid: number }>;
  cost_usd: number;
  duration_ms: number;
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
  const by_scenario: Record<string, { passed: number; failed: number; invalid: number }> = {};
  let passed = 0;
  let failed = 0;
  let valid = 0;
  let invalid = 0;
  let contaminated = 0;
  let cost = 0;
  let duration = 0;
  for (const outcome of outcomes) {
    cost += Number(outcome.cost_usd ?? 0);
    duration += Number(outcome.duration_ms ?? 0);
    if (outcome.contaminated) contaminated += 1;
    const key = `${outcome.scenario}/${outcome.arm}`;
    by_scenario[key] ??= { passed: 0, failed: 0, invalid: 0 };
    if (outcome.invalid) {
      invalid += 1;
      by_scenario[key].invalid += 1;
      continue;
    }
    valid += 1;
    if (runPassed(outcome)) {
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
    by_scenario,
    cost_usd: Number(cost.toFixed(6)),
    duration_ms: duration,
  };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const file = JSON.parse(readFileSync(resolve(REPO_ROOT, SCENARIOS), "utf8")) as ScenarioFile;
  const scenarios = file.scenarios
    .filter(
      (scenario) =>
        options.scenarios.length === 0 ||
        options.scenarios.includes(String(scenario.id)) ||
        options.scenarios.includes(scenario.name),
    )
    .map((scenario) => ({ ...scenario, id: String(scenario.id) })) as Scenario[];

  if (scenarios.length === 0) {
    console.error(`no scenario matched ${options.scenarios.join(", ")}`);
    process.exit(2);
  }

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
      scenario_skills: Object.fromEntries(scenarios.map((s) => [s.name, s.skill])),
      isolation: {
        home: "a throwaway HOME directory",
        config: "a throwaway CLAUDE_CONFIG_DIR directory",
        plugin: "a snapshot copy of plugin.json and skills/, so the scenario file is not reachable",
        filesystem: "bubblewrap: the host is read-only, /tmp is empty, and the user's home is masked except for the toolchain",
        cli_flags: ['--setting-sources ""', "--strict-mcp-config", "--no-session-persistence"],
        max_budget_usd_per_session: options.maxBudgetUsd,
        timeout_ms_per_session: options.timeoutMs,
      },
      summary: summarize(outcomes),
      runs: outcomes,
    };
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    return report;
  };

  for (const scenario of scenarios) {
    const arms = options.arms.filter((arm) => scenario.arms.includes(arm));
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
  if (summary.failed > 0 || summary.invalid > 0) process.exit(1);
}

/** Print the report the way a reader needs it. */
function printSummary(report: Record<string, unknown>): void {
  const summary = report.summary as Summary;
  console.log(`\nmodel ${report.model} · claude ${report.claude_version}`);
  console.log(
    `${summary.passed}/${summary.valid} valid runs passed · ${summary.failed} failed · ${summary.invalid} invalid · ${summary.contaminated} contaminated`,
  );
  console.log(`cost $${summary.cost_usd} · wall ${Math.round(summary.duration_ms / 1000)}s\n`);
  for (const [key, counts] of Object.entries(summary.by_scenario).sort()) {
    console.log(`  ${key}: ${counts.passed} passed, ${counts.failed} failed, ${counts.invalid} invalid`);
  }
  for (const outcome of report.runs as Record<string, unknown>[]) {
    if (outcome.invalid) {
      console.log(`\nINVALID ${outcome.scenario} [${outcome.arm}] run ${outcome.repeat}`);
      console.log(
        `  ${outcome.invalid_reason ?? (outcome.contamination_evidence as string[]).join(", ")}`,
      );
      continue;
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
