#!/usr/bin/env bun
/**
 * Deterministic anti-hardcoding and anti-bypass checks for this repository.
 *
 * The runner ships with the `rill-compiler` package as `rill-quality rules`;
 * this entry point binds it to the repository root and adds the fixture
 * qualification that only the Framework source carries.
 *
 *   bun scripts/rules.ts --check                    # scan this repository
 *   bun scripts/rules.ts --check --fixtures         # assert the rule fixtures only
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  RULES,
  SEMGREP_VERSION,
  annotatedFindings,
  annotatedRules,
  checkRepository as checkRepositoryImpl,
  interpretScan as interpretScanImpl,
  readRuleIds as readRuleIdsImpl,
  ruleConfigMismatch as ruleConfigMismatchImpl,
  scan as scanImpl,
  semgrepAvailable as semgrepAvailableImpl,
  sourceFiles,
  type Result,
  type ScanOptions,
  type ScanOutcome,
} from "../packages/rill-compiler/src/quality/rules";

const ROOT = resolve(import.meta.dir, "..");
/** The canonical rule config ships with the package. */
export const CONFIG = "packages/rill-compiler/quality/no-cheating.yaml";

export { RULES, SEMGREP_VERSION, annotatedFindings, annotatedRules, sourceFiles };
export type { Result, ScanOptions, ScanOutcome };

/** Whether the semgrep binary is runnable here. */
export function semgrepAvailable(command = "semgrep"): boolean {
  return semgrepAvailableImpl(command);
}

export function interpretScan(
  status: number | null,
  stdout: string,
  stderr: string,
  targets: string[],
  options: ScanOptions = {},
): ScanOutcome {
  return interpretScanImpl(status, stdout, stderr, targets, { ...options, root: options.root ?? ROOT });
}

export function scan(targets: string[], options: ScanOptions = {}): ScanOutcome {
  return scanImpl(targets, {
    ...options,
    root: options.root ?? ROOT,
    config: options.config ?? CONFIG,
  });
}

export function readRuleIds(configPath: string, options: Pick<ScanOptions, "root"> = {}): string[] {
  return readRuleIdsImpl(configPath, { ...options, root: options.root ?? ROOT });
}

function ruleConfigMismatch(config: string): Result | null {
  return ruleConfigMismatchImpl(config, { root: ROOT });
}

/** Assert the fixtures demonstrate every rule firing on its annotated line and no legitimate negative firing. */
export function checkFixtures(
  available = semgrepAvailable(),
  options: ScanOptions = {},
): Result[] {
  if (!available) {
    return [
      {
        ok: false,
        message:
          "semgrep is not installed; install Semgrep Community Edition (e.g. `uv tool install semgrep`) to run the rule fixtures",
      },
    ];
  }
  const config = options.config ?? CONFIG;
  const mismatch = ruleConfigMismatch(config);
  if (mismatch) return [mismatch];
  const configured = readRuleIds(config);

  const positiveFiles = ["scripts/rules/fixtures/positive.ts"];
  const negativeFiles = ["scripts/rules/fixtures/negative.ts"];

  const results: Result[] = [];

  const positive = scan(positiveFiles, options);
  if (positive.error) {
    results.push({ ok: false, message: `positive fixture scan failed: ${positive.error}` });
  } else {
    const expected = positiveFiles.flatMap((file) =>
      annotatedFindings(readFileSync(join(ROOT, file), "utf8")),
    );
    for (const rule of RULES) {
      if (!expected.some((entry) => entry.rule === rule)) {
        results.push({ ok: false, message: `positive fixtures lack an annotated true positive for ${rule}` });
      }
    }
    for (const entry of expected) {
      if (!positive.findings.some((f) => f.rule === entry.rule && f.line === entry.line)) {
        results.push({
          ok: false,
          message: `rule ${entry.rule} did not fire at its annotated line ${entry.line}`,
        });
      }
    }
    for (const finding of positive.findings) {
      if (!expected.some((entry) => entry.rule === finding.rule && entry.line === finding.line)) {
        results.push({
          ok: false,
          message: `${finding.path}:${finding.line} fired ${finding.rule} without an annotation`,
        });
      }
    }
  }

  const negative = scan(negativeFiles, options);
  if (negative.error) {
    results.push({ ok: false, message: `negative fixture scan failed: ${negative.error}` });
  } else {
    for (const finding of negative.findings) {
      results.push({
        ok: false,
        message: `${finding.path}:${finding.line} is legitimate but matched ${finding.rule}`,
      });
    }
  }

  if (results.length === 0) {
    results.push({
      ok: true,
      message: `${configured.length} rules: true positives fire, legitimate negatives pass`,
    });
  }
  return results;
}

/** Scan the repository's own source, excluding fixtures and dependencies. */
export function checkRepository(
  available = semgrepAvailable(),
  options: ScanOptions = {},
): Result[] {
  return checkRepositoryImpl(available, {
    ...options,
    root: options.root ?? ROOT,
    config: options.config ?? CONFIG,
    exclude: ["scripts/rules/fixtures", ...(options.exclude ?? [])],
  });
}

function report(results: Result[]): number {
  let failed = 0;
  for (const r of results) {
    if (!r.ok) failed += 1;
    console.log(`${r.ok ? "ok" : "FAIL"}  rules: ${r.message}`);
  }
  return failed;
}

function main(): void {
  const argv = process.argv.slice(2);
  if (!argv.includes("--check")) {
    console.error("usage: bun scripts/rules.ts --check [--fixtures]");
    process.exit(2);
  }
  const results = argv.includes("--fixtures") ? checkFixtures() : checkRepository();
  if (report(results) > 0) {
    console.error("\nrules check failed");
    process.exit(1);
  }
  console.log("\nrules check passed");
}

if (import.meta.main) main();
