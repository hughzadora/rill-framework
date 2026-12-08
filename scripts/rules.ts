#!/usr/bin/env bun
/**
 * Deterministic anti-hardcoding and anti-bypass checks with local Semgrep.
 *
 * `no-cheating.yaml` holds targeted rules for the predictable ways an agent can
 * fake a pass: swallowed errors, fake success, weakened tests, type bypasses,
 * inline suppressions, hardcoded home paths, and floating promises. The
 * fixtures assert both true positives and legitimate negatives.
 *
 * The scanner's JSON is not trusted by itself. A scan passes only when the
 * process exited for the expected reason, every requested target was actually
 * scanned, no scanner error or partial parse was reported, no rule was skipped,
 * and each finding has the documented shape. A nonzero exit, a nonempty
 * `errors` array, an empty `paths.scanned`, or a result that contradicts the
 * exit status is a failure, never an empty pass.
 *
 *   bun scripts/rules.ts --check                    # scan this repository
 *   bun scripts/rules.ts --check --fixtures         # assert the rule fixtures only
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = resolve(import.meta.dir, "..");
export const CONFIG = "scripts/rules/no-cheating.yaml";
/** The scanner version the rules and fixtures were qualified against. */
export const SEMGREP_VERSION = "1.188.0";
export const RULES = [
  "rill-no-swallowed-error",
  "rill-no-fake-success",
  "rill-no-fake-success-expression",
  "rill-no-test-weakening",
  "rill-no-type-bypass",
  "rill-no-inline-suppression",
  "rill-no-project-path-in-reusable-code",
  "rill-no-floating-promise",
];

export type Finding = { rule: string; path: string; line: number; message: string };
export type Result = { ok: boolean; message: string };

export type ScanOptions = {
  config?: string;
  exclude?: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  command?: string;
};

export type ScanOutcome = { findings: Finding[]; error?: string };

/** Whether the semgrep binary is runnable here. */
export function semgrepAvailable(): boolean {
  const probe = spawnSync("semgrep", ["--version"], { encoding: "utf8" });
  return !probe.error && probe.status === 0;
}

type SemgrepError = { message?: unknown; code?: unknown; type?: unknown };
type SemgrepResult = {
  check_id?: unknown;
  path?: unknown;
  start?: { line?: unknown };
  extra?: { message?: unknown };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function describeError(error: SemgrepError): string {
  const code = typeof error.code === "number" ? ` (code ${error.code})` : "";
  const message = typeof error.message === "string" ? error.message : JSON.stringify(error);
  return `${message}${code}`;
}

function describeTargets(targets: string[], cwd: string): string {
  const scanned = targets.map((target) => resolve(cwd, target));
  return scanned.length === 0 ? "(no targets)" : scanned.join(", ");
}

/**
 * Interpret one Semgrep run. This is pure so controlled failure cases can be
 * exercised without a real scanner; `scan` supplies the process result.
 *
 * Clean outcomes are exactly:
 *   - exit 0, no findings, no errors, no skipped rules, nonempty scanned scope;
 *   - exit 1, findings, no errors, no skipped rules, nonempty scanned scope.
 *
 * Everything else is an error. In particular a nonempty `errors` array is
 * fatal even when Semgrep exits 0: `PartialParsing` means a target was not
 * fully analyzed, so a clean-looking result cannot be trusted.
 */
export function interpretScan(
  status: number | null,
  stdout: string,
  stderr: string,
  targets: string[],
  options: ScanOptions = {},
): ScanOutcome {
  const cwd = options.cwd ?? ROOT;
  if (status === null) {
    return {
      findings: [],
      error: `semgrep did not run: ${stderr.trim() || "no process status"}`,
    };
  }
  const output = stdout.trim();
  if (!output.startsWith("{")) {
    return {
      findings: [],
      error: `semgrep produced no JSON (exit ${status}): ${stderr.trim() || output || "empty output"}`,
    };
  }

  let body: unknown;
  try {
    body = JSON.parse(output);
  } catch (error) {
    return {
      findings: [],
      error: `semgrep JSON parse failed: ${(error as Error).message}`,
    };
  }
  if (!isRecord(body)) {
    return { findings: [], error: "semgrep JSON is not an object" };
  }
  if (body.version !== SEMGREP_VERSION) {
    return {
      findings: [],
      error: `semgrep version ${JSON.stringify(body.version)} does not match the pinned ${SEMGREP_VERSION}; upgrade deliberately and re-run the fixtures`,
    };
  }

  const results = body.results;
  const errors = body.errors;
  const paths = body.paths;
  const skippedRules = body.skipped_rules;
  if (!Array.isArray(results)) {
    return { findings: [], error: "semgrep JSON has no results array" };
  }
  if (!Array.isArray(errors)) {
    return { findings: [], error: "semgrep JSON has no errors array" };
  }
  if (!isRecord(paths) || !Array.isArray(paths.scanned)) {
    return { findings: [], error: "semgrep JSON has no paths.scanned array" };
  }
  if (!Array.isArray(skippedRules)) {
    return { findings: [], error: "semgrep JSON has no skipped_rules array" };
  }

  if (errors.length > 0) {
    return {
      findings: [],
      error: `semgrep reported ${errors.length} error(s): ${errors
        .map((error) => describeError(isRecord(error) ? error : { message: error }))
        .join("; ")}`,
    };
  }
  if (skippedRules.length > 0) {
    return {
      findings: [],
      error: `semgrep skipped ${skippedRules.length} rule(s): ${skippedRules.join(", ")}`,
    };
  }
  if (status !== 0 && status !== 1) {
    return {
      findings: [],
      error: `semgrep exited ${status}: ${stderr.trim() || "unexpected scanner failure"}`,
    };
  }
  if (status === 0 && results.length > 0) {
    return {
      findings: [],
      error: `semgrep exited 0 but reported ${results.length} finding(s); the exit status and results contradict each other`,
    };
  }
  if (status === 1 && results.length === 0) {
    return {
      findings: [],
      error: "semgrep exited 1 but reported no findings; the exit status and results contradict each other",
    };
  }

  const findings: Finding[] = [];
  for (const [index, raw] of results.entries()) {
    if (!isRecord(raw)) {
      return { findings: [], error: `semgrep result ${index} is not an object` };
    }
    const result = raw as SemgrepResult;
    const rule = typeof result.check_id === "string" ? result.check_id.split(".").pop() ?? "" : "";
    const path = result.path;
    const line = result.start?.line;
    if (!rule) return { findings: [], error: `semgrep result ${index} has no check_id` };
    if (typeof path !== "string" || path.length === 0) {
      return { findings: [], error: `semgrep result ${index} has no path` };
    }
    if (typeof line !== "number" || !Number.isInteger(line) || line < 1) {
      return { findings: [], error: `semgrep result ${index} has no positive start.line` };
    }
    findings.push({
      rule,
      path,
      line,
      message: typeof result.extra?.message === "string" ? result.extra.message : "",
    });
  }

  const scanned = paths.scanned.map(String);
  if (scanned.length === 0) {
    return {
      findings: [],
      error: `semgrep scanned no files for ${describeTargets(targets, cwd)}; an empty scan is not a pass`,
    };
  }
  const skipped = paths.skipped;
  if (skipped !== undefined) {
    if (!Array.isArray(skipped)) {
      return { findings: [], error: "semgrep JSON paths.skipped is not an array" };
    }
    if (skipped.length > 0) {
      return {
        findings: [],
        error: `semgrep skipped ${skipped.length} file(s): ${skipped
          .map((entry) => (isRecord(entry) ? String(entry.path ?? JSON.stringify(entry)) : String(entry)))
          .join(", ")}`,
      };
    }
  }

  const scannedAbs = scanned.map((path) => resolve(cwd, path));
  for (const target of targets) {
    const targetAbs = resolve(cwd, target);
    if (!existsSync(targetAbs)) {
      return { findings: [], error: `scan target does not exist: ${target}` };
    }
    if (!statSync(targetAbs).isFile()) {
      return {
        findings: [],
        error: `scan target must be a file, not a directory: ${target}; enumerate its source files`,
      };
    }
    if (!scannedAbs.includes(targetAbs)) {
      return {
        findings: [],
        error: `scan target was not scanned: ${target} (scanned ${scanned.length} file(s))`,
      };
    }
  }

  return { findings };
}

/**
 * Run the rules against targets and return findings.
 *
 * `--error` makes a finding exit 1, so the exit status and the JSON results
 * must agree. `--exclude` is passed separately from the targets so scope
 * validation only checks paths that were actually requested.
 */
export function scan(targets: string[], options: ScanOptions = {}): ScanOutcome {
  const cwd = options.cwd ?? ROOT;
  const args = [
    "scan",
    "--config",
    options.config ?? CONFIG,
    "--json",
    "--quiet",
    "--error",
    "--disable-version-check",
    ...(options.exclude ?? []).flatMap((path) => ["--exclude", path]),
    ...targets,
  ];
  const res = spawnSync(options.command ?? "semgrep", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, SEMGREP_SEND_METRICS: "off", ...options.env },
  });
  if (res.error) return { findings: [], error: res.error.message };
  return interpretScan(res.status, res.stdout ?? "", res.stderr ?? "", targets, { ...options, cwd });
}

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

/**
 * Enumerate source files under `root`, skipping the given repository-relative
 * directories. Explicit files are passed to Semgrep so its default ignore
 * patterns cannot silently drop a test directory from the scan.
 */
export function sourceFiles(root: string, exclude: string[] = []): string[] {
  const excluded = exclude.map((path) => resolve(root, path));
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const abs = join(dir, entry.name);
      if (excluded.some((path) => abs === path || abs.startsWith(`${path}${sep}`))) continue;
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".git") continue;
        walk(abs);
      } else if (entry.isFile() && SOURCE_EXTENSIONS.has(extname(entry.name))) {
        files.push(abs);
      }
    }
  };
  walk(resolve(root));
  return files.sort();
}

/** Rule ids declared by a Semgrep config file, in file order. */
export function readRuleIds(configPath: string): string[] {
  const text = readFileSync(resolve(ROOT, configPath), "utf8");
  return [...text.matchAll(/^\s*-\s*id:\s*([A-Za-z0-9_-]+)\s*$/gm)].map((match) => match[1]);
}

/** Rule ids and the exact lines where a fixture expects them. */
export function annotatedFindings(text: string): Array<{ rule: string; line: number }> {
  const out: Array<{ rule: string; line: number }> = [];
  text.split("\n").forEach((line, index) => {
    for (const match of line.matchAll(/ruleid:\s*(rill-[a-z-]+)/g)) {
      out.push({ rule: match[1], line: index + 1 });
    }
  });
  return out;
}

/** Rule ids named by `ruleid:` annotations in a fixture file. */
export function annotatedRules(text: string): Set<string> {
  return new Set(annotatedFindings(text).map((entry) => entry.rule));
}

/** Fail closed when the config and the RULES list disagree. */
function ruleConfigMismatch(config: string): Result | null {
  let configured: string[];
  try {
    configured = readRuleIds(config);
  } catch (error) {
    return { ok: false, message: `rule config ${config} is unreadable: ${(error as Error).message}` };
  }
  const missing = RULES.filter((id) => !configured.includes(id));
  const extra = configured.filter((id) => !RULES.includes(id));
  if (missing.length === 0 && extra.length === 0) return null;
  return {
    ok: false,
    message: `rule config and RULES disagree: missing [${missing.join(", ")}], extra [${extra.join(", ")}]`,
  };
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
  if (!available) {
    return [
      {
        ok: false,
        message:
          "semgrep is not installed; install Semgrep Community Edition (e.g. `uv tool install semgrep`) before running the quality gate",
      },
    ];
  }
  const mismatch = ruleConfigMismatch(options.config ?? CONFIG);
  if (mismatch) return [mismatch];
  const files = sourceFiles(ROOT, [
    "node_modules",
    ".git",
    "scripts/rules/fixtures",
    "dist",
    "coverage",
    ".turbo",
    ...(options.exclude ?? []),
  ]);
  if (files.length === 0) {
    return [{ ok: false, message: "no source files found to scan" }];
  }
  const scanResult = scan(files, { ...options, exclude: [] });
  if (scanResult.error) {
    return [{ ok: false, message: `repository scan failed: ${scanResult.error}` }];
  }
  if (scanResult.findings.length > 0) {
    return scanResult.findings.map((f) => ({
      ok: false,
      message: `${f.path}:${f.line} ${f.rule}: ${f.message}`,
    }));
  }
  return [{ ok: true, message: "no anti-hardcoding or anti-bypass findings in the repository" }];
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
