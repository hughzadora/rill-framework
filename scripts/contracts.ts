#!/usr/bin/env bun
/**
 * Contract compatibility checking.
 *
 * Uses oasdiff for OpenAPI contract diffing and breaking change detection.
 * For CLI/SDK boundaries, uses semantic versioning and schema validation.
 *
 *   bun scripts/contracts.ts --check                    # check all contracts
 *   bun scripts/contracts.ts --check --openapi prev.yaml --openapi curr.yaml  # check OpenAPI diff
 *   bun scripts/contracts.ts --check --cli              # check CLI compatibility
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import Ajv2020 from "ajv/dist/2020";

const ROOT = resolve(import.meta.dir, "..");

export type Result = { ok: boolean; message: string };

export type ContractConfig = {
  schema_version: number;
  openapi?: {
    previous?: string;
    current?: string;
    breaking_changes_allowed?: boolean;
  };
  cli?: {
    previous_version?: string;
    current_version?: string;
    command_schema_path?: string;
  };
  sdk?: {
    previous_version?: string;
    current_version?: string;
    schema_path?: string;
  };
};

export function validateAgainstSchema(
  schema: object,
  data: unknown,
): { valid: boolean; errors: string[] } {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  const valid = validate(data) as boolean;
  const errors = (validate.errors ?? []).map(
    (e) => `${e.instancePath || "(root)"} ${e.message}`,
  );
  return { valid, errors };
}

/** Read a YAML or JSON file as an object. */
function readSpec(path: string): object {
  const abs = join(ROOT, path);
  const content = readFileSync(abs, "utf8");
  if (path.endsWith(".yaml") || path.endsWith(".yml")) {
    // Simple YAML parsing for basic OpenAPI - use a proper YAML parser in production
    // For now, we'll use JSON only or require a YAML parser
    throw new Error("YAML parsing not implemented; use JSON or add yaml dependency");
  }
  return JSON.parse(content);
}

/**
 * Run oasdiff and classify the change between two OpenAPI specs.
 *
 * `oasdiff breaking --fail-on ERR` exits non-zero when the newer spec breaks
 * the older one, and prints each breaking change as a JSON array. A spawn
 * failure (the binary is absent) is an error, never an empty pass.
 */
export function runOasdiff(
  previous: string,
  current: string,
): { breaking: string[]; additive: string[]; error?: string } {
  const result = spawnSync(
    "oasdiff",
    ["breaking", "--fail-on", "ERR", "--format", "json", previous, current],
    { encoding: "utf8", cwd: ROOT },
  );

  // Handle command not found or other spawn errors
  if (result.error || result.status === null) {
    return {
      breaking: [],
      additive: [],
      error: result.error?.message ?? "oasdiff command not found or failed to spawn",
    };
  }

  if (result.status !== 0 && !result.stdout?.trim().startsWith("[")) {
    // Non-zero without a findings array: oasdiff itself failed.
    return { breaking: [], additive: [], error: (result.stderr ?? "oasdiff failed").trim() };
  }

  let breaking: string[] = [];
  const stdout = result.stdout?.trim() ?? "";
  if (stdout.startsWith("[")) {
    try {
      const findings = JSON.parse(stdout) as Array<{ id: string; operation?: string; path?: string; text: string }>;
      breaking = findings.map((f) => `${f.id} at ${f.operation ?? "?"} ${f.path ?? ""}: ${f.text}`.trim());
    } catch {
      breaking = stdout.split("\n").filter((line) => line.trim().length > 0);
    }
  }

  // Additive changes come from the human-readable diff.
  const additiveResult = spawnSync("oasdiff", ["diff", "--format", "text", previous, current], {
    encoding: "utf8",
    cwd: ROOT,
  });

  const additiveOutput = additiveResult.stdout?.trim() ?? "";
  const additive = additiveOutput
    ? additiveOutput.split("\n").filter((line) => line.trim().length > 0)
    : [];

  return { breaking, additive };
}

/** Check OpenAPI contract compatibility. */
export function checkOpenApiCompat(
  previousPath: string,
  currentPath: string,
  allowBreaking = false,
): Result[] {
  const results: Result[] = [];

  if (!existsSync(join(ROOT, previousPath))) {
    results.push({ ok: false, message: `Previous OpenAPI spec not found: ${previousPath}` });
    return results;
  }
  if (!existsSync(join(ROOT, currentPath))) {
    results.push({ ok: false, message: `Current OpenAPI spec not found: ${currentPath}` });
    return results;
  }

  try {
    const { breaking, additive, error } = runOasdiff(previousPath, currentPath);

    if (error) {
      results.push({ ok: false, message: `oasdiff error: ${error}` });
      return results;
    }

    if (breaking.length > 0) {
      if (allowBreaking) {
        results.push({
          ok: true,
          message: `OpenAPI: ${breaking.length} breaking change(s) detected (allowed): ${breaking.join("; ")}`,
        });
      } else {
        results.push({
          ok: false,
          message: `OpenAPI: ${breaking.length} breaking change(s) detected: ${breaking.join("; ")}`,
        });
      }
    } else {
      results.push({ ok: true, message: "OpenAPI: no breaking changes detected" });
    }

    if (additive.length > 0) {
      results.push({
        ok: true,
        message: `OpenAPI: ${additive.length} additive change(s): ${additive.slice(0, 5).join("; ")}${additive.length > 5 ? "..." : ""}`,
      });
    } else {
      results.push({ ok: true, message: "OpenAPI: no additive changes detected" });
    }
  } catch (error) {
    results.push({ ok: false, message: `OpenAPI check failed: ${(error as Error).message}` });
  }

  return results;
}

/** Check CLI command schema compatibility. */
export function checkCliCompat(
  previousSchemaPath: string,
  currentSchemaPath: string,
): Result[] {
  const results: Result[] = [];

  if (!existsSync(join(ROOT, previousSchemaPath))) {
    results.push({ ok: false, message: `Previous CLI schema not found: ${previousSchemaPath}` });
    return results;
  }
  if (!existsSync(join(ROOT, currentSchemaPath))) {
    results.push({ ok: false, message: `Current CLI schema not found: ${currentSchemaPath}` });
    return results;
  }

  try {
    const previous = JSON.parse(readFileSync(join(ROOT, previousSchemaPath), "utf8"));
    const current = JSON.parse(readFileSync(join(ROOT, currentSchemaPath), "utf8"));

    // Check that all previous commands exist in current
    const prevCommands = previous.commands ?? [];
    const currCommands = current.commands ?? [];
    const prevCommandNames = new Set(prevCommands.map((c: any) => c.name));
    const currCommandNames = new Set(currCommands.map((c: any) => c.name));

    const removed = [...prevCommandNames].filter((name) => !currCommandNames.has(name));
    if (removed.length > 0) {
      results.push({ ok: false, message: `CLI: removed commands: ${removed.join(", ")}` });
    }

    // Check that existing commands haven't removed required flags/args
    for (const prevCmd of prevCommands) {
      const currCmd = currCommands.find((c: any) => c.name === prevCmd.name);
      if (!currCmd) continue;

      const prevFlags = new Set((prevCmd.flags ?? []).filter((f: any) => f.required).map((f: any) => f.name));
      const currFlags = new Set((currCmd.flags ?? []).filter((f: any) => f.required).map((f: any) => f.name));
      const removedRequiredFlags = [...prevFlags].filter((name) => !currFlags.has(name));
      if (removedRequiredFlags.length > 0) {
        results.push({
          ok: false,
          message: `CLI command "${prevCmd.name}": removed required flags: ${removedRequiredFlags.join(", ")}`,
        });
      }

      const prevArgs = new Set((prevCmd.args ?? []).filter((a: any) => a.required).map((a: any) => a.name));
      const currArgs = new Set((currCmd.args ?? []).filter((a: any) => a.required).map((a: any) => a.name));
      const removedRequiredArgs = [...prevArgs].filter((name) => !currArgs.has(name));
      if (removedRequiredArgs.length > 0) {
        results.push({
          ok: false,
          message: `CLI command "${prevCmd.name}": removed required args: ${removedRequiredArgs.join(", ")}`,
        });
      }
    }

    // Report additive changes
    const addedCommands = [...currCommandNames].filter((name) => !prevCommandNames.has(name));
    if (addedCommands.length > 0) {
      results.push({ ok: true, message: `CLI: added commands (additive): ${addedCommands.join(", ")}` });
    }

    if (results.length === 0) {
      results.push({ ok: true, message: "CLI: no breaking changes detected" });
    }
  } catch (error) {
    results.push({ ok: false, message: `CLI check failed: ${(error as Error).message}` });
  }

  return results;
}

/** Check SDK schema compatibility. */
export function checkSdkCompat(
  previousSchemaPath: string,
  currentSchemaPath: string,
): Result[] {
  const results: Result[] = [];

  if (!existsSync(join(ROOT, previousSchemaPath))) {
    results.push({ ok: false, message: `Previous SDK schema not found: ${previousSchemaPath}` });
    return results;
  }
  if (!existsSync(join(ROOT, currentSchemaPath))) {
    results.push({ ok: false, message: `Current SDK schema not found: ${currentSchemaPath}` });
    return results;
  }

  try {
    const previous = JSON.parse(readFileSync(join(ROOT, previousSchemaPath), "utf8"));
    const current = JSON.parse(readFileSync(join(ROOT, currentSchemaPath), "utf8"));

    // Check that previous schema's required fields are still present in current
    if (previous.required && current.required) {
      const prevRequired = new Set(previous.required);
      const currRequired = new Set(current.required);
      const removedRequired = [...prevRequired].filter((field) => !currRequired.has(field));
      if (removedRequired.length > 0) {
        results.push({ ok: false, message: `SDK: removed required fields: ${removedRequired.join(", ")}` });
      }
    }

    // Check that previous properties still exist in current
    if (previous.properties && current.properties) {
      const prevProps = new Set(Object.keys(previous.properties));
      const currProps = new Set(Object.keys(current.properties));
      const removedProps = [...prevProps].filter((prop) => !currProps.has(prop));
      if (removedProps.length > 0) {
        results.push({ ok: false, message: `SDK: removed properties: ${removedProps.join(", ")}` });
      }
    }

    const addedProps = previous.properties && current.properties
      ? [...Object.keys(current.properties)].filter((prop) => !previous.properties?.[prop])
      : [];
    if (addedProps.length > 0) {
      results.push({ ok: true, message: `SDK: added properties (additive): ${addedProps.slice(0, 10).join(", ")}${addedProps.length > 10 ? "..." : ""}` });
    }

    if (results.length === 0) {
      results.push({ ok: true, message: "SDK: no breaking changes detected" });
    }
  } catch (error) {
    results.push({ ok: false, message: `SDK check failed: ${(error as Error).message}` });
  }

  return results;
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

function report(groups: Array<[string, Result[]]>): number {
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

  const failed = report(groups);
  if (failed > 0) {
    console.error(`\n${failed} contract check(s) failed`);
    process.exit(1);
  }
  console.log("\nall contract checks passed");
}

if (import.meta.main) main();