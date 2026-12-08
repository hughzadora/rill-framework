#!/usr/bin/env bun
/**
 * rill-quality CLI: executable quality checks shipped with rill-compiler.
 *
 *   rill-quality rules [--root <dir>] [--config <yaml>] [--command <semgrep>]
 *                      [--exclude <dir>]... [--json]
 *   rill-quality contracts --config <file> [--root <dir>] [--oasdiff <path>] [--json]
 *
 * `rules` runs the bundled anti-bypass rules over the project's source files.
 * `contracts` compares the OpenAPI/CLI/SDK boundaries a contract document
 * declares. The scanner (Semgrep) and oasdiff are separately installed
 * upstream tools; a missing or unusable tool is a failure, never a pass.
 *
 * Paths given on the command line resolve from the current directory. Paths
 * inside a contract document resolve from `--root`.
 *
 * Exit codes: 0 pass, 1 check failure (including an unreadable or invalid
 * config), 2 usage error.
 */
import { resolve } from "node:path";
import {
  DEFAULT_RULES_CONFIG,
  checkRepository,
  semgrepAvailable,
  type Result,
} from "../src/quality/rules";
import { checkQualityContracts } from "../src/quality/contracts";

function usage(): number {
  console.error(
    "usage: rill-quality <rules|contracts> [options]\n" +
      "  rules [--root <dir>] [--config <yaml>] [--command <semgrep>] [--exclude <dir>]... [--json]\n" +
      "  contracts --config <file> [--root <dir>] [--oasdiff <path>] [--json]",
  );
  return 2;
}

/** Read the value after a flag, failing when it is missing. */
function flagValue(argv: string[], index: number, flag: string): string {
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`${flag} needs a value`);
  }
  return value;
}

function report(groups: Array<[string, Result[]]>, json: boolean): number {
  if (json) {
    const findings = groups.flatMap(([name, results]) => results.map((r) => ({ gate: name, ...r })));
    console.log(JSON.stringify({ ok: findings.every((r) => r.ok), findings }, null, 2));
    return findings.filter((r) => !r.ok).length;
  }
  let failed = 0;
  for (const [name, results] of groups) {
    for (const r of results) {
      if (!r.ok) failed += 1;
      console.log(`${r.ok ? "ok" : "FAIL"}  ${name}: ${r.message}`);
    }
  }
  return failed;
}

function rules(argv: string[]): number {
  let root = process.cwd();
  let config = DEFAULT_RULES_CONFIG;
  let command = "semgrep";
  let json = false;
  const exclude: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root") root = resolve(flagValue(argv, i++, arg));
    else if (arg === "--config") config = resolve(flagValue(argv, i++, arg));
    else if (arg === "--command") command = flagValue(argv, i++, arg);
    else if (arg === "--exclude") exclude.push(flagValue(argv, i++, arg));
    else if (arg === "--json") json = true;
    else return usage();
  }
  const results = checkRepository(semgrepAvailable(command), { root, config, command, exclude });
  return report([["rules", results]], json) > 0 ? 1 : 0;
}

function contracts(argv: string[]): number {
  let root = process.cwd();
  let configPath: string | undefined;
  let command = "oasdiff";
  let json = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--root") root = resolve(flagValue(argv, i++, arg));
    else if (arg === "--config") configPath = resolve(flagValue(argv, i++, arg));
    else if (arg === "--oasdiff") command = flagValue(argv, i++, arg);
    else if (arg === "--json") json = true;
    else return usage();
  }
  if (!configPath) return usage();
  const outcome = checkQualityContracts(configPath, { root, command });
  if (outcome.error || !outcome.groups) {
    return report([["contracts", [{ ok: false, message: outcome.error ?? "no contract checks ran" }]]], json) > 0 ? 1 : 0;
  }
  return report(outcome.groups, json) > 0 ? 1 : 0;
}

function main(): number {
  const [subcommand, ...rest] = process.argv.slice(2);
  try {
    if (subcommand === "rules") return rules(rest);
    if (subcommand === "contracts") return contracts(rest);
    return usage();
  } catch (error) {
    console.error(`rill-quality: ${(error as Error).message}`);
    return 1;
  }
}

process.exit(main());
