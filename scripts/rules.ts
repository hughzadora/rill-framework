#!/usr/bin/env bun
/**
 * Deterministic anti-hardcoding and anti-bypass checks with local Semgrep.
 *
 * `no-cheating.yaml` holds targeted rules for the predictable ways an agent can
 * fake a pass: swallowed errors, fake success, weakened tests, type bypasses,
 * inline suppressions, hardcoded home paths, floating promises, and hand edits
 * to generated files. The fixtures assert both true positives and legitimate
 * negatives.
 *
 *   bun scripts/rules.ts --check                    # scan this repository
 *   bun scripts/rules.ts --check --fixtures         # assert the rule fixtures only
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const ROOT = resolve(import.meta.dir, "..");
export const CONFIG = "scripts/rules/no-cheating.yaml";
export const RULES = [
  "rill-no-swallowed-error",
  "rill-no-fake-success",
  "rill-no-test-weakening",
  "rill-no-type-bypass",
  "rill-no-inline-suppression",
  "rill-no-project-path-in-reusable-code",
  "rill-no-floating-promise",
  "rill-no-generated-file-write",
];

export type Finding = { rule: string; path: string; line: number; message: string };
export type Result = { ok: boolean; message: string };

/** Whether the semgrep binary is runnable here. */
export function semgrepAvailable(): boolean {
  const probe = spawnSync("semgrep", ["--version"], { encoding: "utf8" });
  return !probe.error && probe.status === 0;
}

/** Run the rules against targets and return findings. A spawn failure is an error, not a pass. */
export function scan(
  targets: string[],
  config = CONFIG,
): { findings: Finding[]; error?: string } {
  const res = spawnSync(
    "semgrep",
    ["scan", "--config", config, "--json", "--quiet", "--disable-version-check", ...targets],
    {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...process.env, SEMGREP_SEND_METRICS: "off" },
    },
  );
  if (res.error) return { findings: [], error: res.error.message };
  const stdout = (res.stdout ?? "").trim();
  if (!stdout.startsWith("{")) {
    return {
      findings: [],
      error: (res.stderr ?? "semgrep produced no JSON").trim() || `semgrep exited ${res.status}`,
    };
  }
  let body: { results?: Array<Record<string, any>>; errors?: unknown[] };
  try {
    body = JSON.parse(stdout);
  } catch (error) {
    return { findings: [], error: `semgrep JSON parse failed: ${(error as Error).message}` };
  }
  const findings = (body.results ?? []).map((r) => ({
    rule: String(r.check_id ?? "").split(".").pop() ?? "",
    path: String(r.path ?? ""),
    line: Number(r.start?.line ?? 0),
    message: String(r.extra?.message ?? ""),
  }));
  return { findings };
}

/** Rule ids named by `ruleid:` annotations in a fixture file. */
export function annotatedRules(text: string): Set<string> {
  const ids = new Set<string>();
  for (const match of text.matchAll(/ruleid:\s*(rill-[a-z-]+)/g)) ids.add(match[1]);
  return ids;
}

/** Assert the fixtures demonstrate every rule firing and no legitimate negative firing. */
export function checkFixtures(
  available = semgrepAvailable(),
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
  const positiveFiles = [
    "scripts/rules/fixtures/positive.ts",
    "scripts/rules/fixtures/generated/sample.gen.ts",
  ];
  const negativeFiles = ["scripts/rules/fixtures/negative.ts"];

  const results: Result[] = [];

  const positive = scan(positiveFiles);
  if (positive.error) {
    results.push({ ok: false, message: `positive fixture scan failed: ${positive.error}` });
  } else {
    const fired = new Set(positive.findings.map((f) => f.rule));
    const expected = new Set<string>();
    for (const file of positiveFiles) {
      for (const id of annotatedRules(readFileSync(join(ROOT, file), "utf8"))) expected.add(id);
    }
    for (const rule of RULES) {
      if (!expected.has(rule)) {
        results.push({ ok: false, message: `positive fixtures lack an annotated true positive for ${rule}` });
      } else if (!fired.has(rule)) {
        results.push({ ok: false, message: `rule ${rule} did not fire on its true positive` });
      }
    }
  }

  const negative = scan(negativeFiles);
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
    results.push({ ok: true, message: `${RULES.length} rules: true positives fire, legitimate negatives pass` });
  }
  return results;
}

/** Scan the repository's own source, excluding fixtures and dependencies. */
export function checkRepository(available = semgrepAvailable()): Result[] {
  if (!available) {
    return [
      {
        ok: false,
        message:
          "semgrep is not installed; install Semgrep Community Edition (e.g. `uv tool install semgrep`) before running the quality gate",
      },
    ];
  }
  const scanResult = scan([
    "--exclude",
    "scripts/rules/fixtures",
    "--exclude",
    "node_modules",
    ".",
  ]);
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