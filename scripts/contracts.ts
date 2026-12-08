#!/usr/bin/env bun
/**
 * Contract compatibility checking for this repository.
 *
 * The implementation ships with the `rill-compiler` package as
 * `rill-quality contracts`; this entry point binds it to the repository root
 * and keeps the flag-based interface used by `bun run check:contracts`.
 *
 *   bun scripts/contracts.ts --check                    # requires flags
 *   bun scripts/contracts.ts --check --openapi-previous prev.yaml --openapi-current curr.yaml
 *   bun scripts/contracts.ts --check --cli-previous a.json --cli-current b.json
 *   bun scripts/contracts.ts --check --sdk-previous a.json --sdk-current b.json
 */
import { resolve } from "node:path";
import {
  checkCliCompat as checkCliCompatImpl,
  checkOpenApiCompat as checkOpenApiCompatImpl,
  checkSdkCompat as checkSdkCompatImpl,
  runOasdiff as runOasdiffImpl,
  validateAgainstSchema,
  type OasdiffOptions,
  type Result,
} from "../packages/rill-compiler/src/quality/contracts";

const ROOT = resolve(import.meta.dir, "..");

export { validateAgainstSchema };
export type { Result };

const bindRoot = (options: OasdiffOptions): OasdiffOptions => ({ ...options, root: options.root ?? ROOT });

export function runOasdiff(
  previous: string,
  current: string,
  options: OasdiffOptions = {},
): ReturnType<typeof runOasdiffImpl> {
  return runOasdiffImpl(previous, current, bindRoot(options));
}

export function checkOpenApiCompat(
  previousPath: string,
  currentPath: string,
  allowBreaking = false,
  options: OasdiffOptions = {},
): Result[] {
  return checkOpenApiCompatImpl(previousPath, currentPath, allowBreaking, bindRoot(options));
}

export function checkCliCompat(
  previousSchemaPath: string,
  currentSchemaPath: string,
  options: OasdiffOptions = {},
): Result[] {
  return checkCliCompatImpl(previousSchemaPath, currentSchemaPath, bindRoot(options));
}

export function checkSdkCompat(
  previousSchemaPath: string,
  currentSchemaPath: string,
  options: OasdiffOptions = {},
): Result[] {
  return checkSdkCompatImpl(previousSchemaPath, currentSchemaPath, bindRoot(options));
}

/** Main entry point. */
type Cli = {
  check: boolean;
  openapi?: { previous?: string; current?: string; allowBreaking?: boolean };
  cli?: { previous?: string; current?: string };
  sdk?: { previous?: string; current?: string };
  json: boolean;
};

function parseArgs(argv: string[]): Cli {
  const cli: Cli = { check: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") cli.check = true;
    else if (arg === "--json") cli.json = true;
    else if (arg === "--openapi-previous") cli.openapi = { ...cli.openapi, previous: argv[++i] };
    else if (arg === "--openapi-current") cli.openapi = { ...cli.openapi, current: argv[++i] };
    else if (arg === "--allow-breaking") cli.openapi = { ...cli.openapi, allowBreaking: true };
    else if (arg === "--cli-previous") cli.cli = { ...cli.cli, previous: argv[++i] };
    else if (arg === "--cli-current") cli.cli = { ...cli.cli, current: argv[++i] };
    else if (arg === "--sdk-previous") cli.sdk = { ...cli.sdk, previous: argv[++i] };
    else if (arg === "--sdk-current") cli.sdk = { ...cli.sdk, current: argv[++i] };
  }
  return cli;
}

function report(groups: Array<[string, Result[]]>, json = false): number {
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

function main(): void {
  const cli = parseArgs(process.argv.slice(2));

  if (!cli.check) {
    console.error("usage: bun scripts/contracts.ts --check [options]");
    console.error("  --openapi-previous <path> --openapi-current <path> [--allow-breaking]");
    console.error("  --cli-previous <path> --cli-current <path>");
    console.error("  --sdk-previous <path> --sdk-current <path>");
    console.error("  --json");
    process.exit(2);
  }

  const groups: Array<[string, Result[]]> = [];

  if (cli.openapi?.previous && cli.openapi?.current) {
    groups.push(["openapi", checkOpenApiCompat(cli.openapi.previous, cli.openapi.current, cli.openapi.allowBreaking)]);
  }

  if (cli.cli?.previous && cli.cli?.current) {
    groups.push(["cli", checkCliCompat(cli.cli.previous, cli.cli.current)]);
  }

  if (cli.sdk?.previous && cli.sdk?.current) {
    groups.push(["sdk", checkSdkCompat(cli.sdk.previous, cli.sdk.current)]);
  }

  if (groups.length === 0) {
    console.error("No contract checks specified. Provide at least one --openapi-*, --cli-*, or --sdk-* pair.");
    process.exit(2);
  }

  const failed = report(groups, cli.json);
  if (failed > 0) {
    if (!cli.json) console.error(`\n${failed} contract check(s) failed`);
    process.exit(1);
  }
  if (!cli.json) console.log("\nall contract checks passed");
}

if (import.meta.main) main();
