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
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Repository-relative paths resolve from ROOT; absolute paths are used as given. */
function absPath(path: string): string {
  return isAbsolute(path) ? path : join(ROOT, path);
}

export type OasdiffOptions = { env?: NodeJS.ProcessEnv; command?: string };

type NamedSpec = { name: string; required?: boolean };
type CliCommand = { name: string; flags?: NamedSpec[]; args?: NamedSpec[] };
type SdkContract = { properties: Record<string, unknown>; required?: string[] };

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
  options: OasdiffOptions = {},
): { breaking: string[]; additive: string[]; error?: string } {
  const command = options.command ?? "oasdiff";
  const env = { ...process.env, ...options.env };
  const result = spawnSync(
    command,
    ["breaking", "--fail-on", "ERR", "--format", "json", previous, current],
    { encoding: "utf8", cwd: ROOT, env },
  );

  // Handle command not found or other spawn errors
  if (result.error || result.status === null) {
    return {
      breaking: [],
      additive: [],
      error: result.error?.message ?? "oasdiff command not found or failed to spawn",
    };
  }

  const stdout = (result.stdout ?? "").trim();
  if (!stdout.startsWith("[")) {
    return {
      breaking: [],
      additive: [],
      error: `oasdiff breaking produced no JSON array (exit ${result.status}): ${(result.stderr ?? "").trim() || stdout || "empty output"}`,
    };
  }

  let findings: unknown;
  try {
    findings = JSON.parse(stdout);
  } catch (error) {
    return {
      breaking: [],
      additive: [],
      error: `oasdiff breaking JSON parse failed: ${(error as Error).message}`,
    };
  }
  if (!Array.isArray(findings)) {
    return { breaking: [], additive: [], error: "oasdiff breaking JSON is not an array" };
  }
  if (result.status !== 0 && result.status !== 1) {
    return {
      breaking: [],
      additive: [],
      error: `oasdiff breaking exited ${result.status}: ${(result.stderr ?? "").trim() || "unexpected oasdiff failure"}`,
    };
  }
  if (result.status === 0 && findings.length > 0) {
    return {
      breaking: [],
      additive: [],
      error: `oasdiff exited 0 but reported ${findings.length} breaking change(s); the exit status and findings contradict each other`,
    };
  }
  if (result.status === 1 && findings.length === 0) {
    return {
      breaking: [],
      additive: [],
      error: "oasdiff exited 1 but reported no breaking changes; the exit status and findings contradict each other",
    };
  }

  const breaking: string[] = [];
  for (const [index, finding] of findings.entries()) {
    if (!isRecord(finding) || typeof finding.id !== "string" || finding.id.length === 0 || typeof finding.text !== "string") {
      return {
        breaking: [],
        additive: [],
        error: `oasdiff breaking finding ${index} has no id and text`,
      };
    }
    const operation = typeof finding.operation === "string" ? finding.operation : "?";
    const path = typeof finding.path === "string" ? finding.path : "";
    breaking.push(`${finding.id} at ${operation} ${path}: ${finding.text}`.trim());
  }

  // Additive changes come from the human-readable diff.
  const additiveResult = spawnSync(command, ["diff", "--format", "text", previous, current], {
    encoding: "utf8",
    cwd: ROOT,
    env,
  });
  if (additiveResult.error || additiveResult.status === null) {
    return {
      breaking: [],
      additive: [],
      error: additiveResult.error?.message ?? "oasdiff diff failed to spawn",
    };
  }
  if (additiveResult.status !== 0) {
    return {
      breaking: [],
      additive: [],
      error: `oasdiff diff exited ${additiveResult.status}: ${(additiveResult.stderr ?? "").trim() || "unexpected diff failure"}`,
    };
  }

  const additiveOutput = (additiveResult.stdout ?? "").trim();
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
  options: OasdiffOptions = {},
): Result[] {
  const results: Result[] = [];

  if (!existsSync(absPath(previousPath))) {
    results.push({ ok: false, message: `Previous OpenAPI spec not found: ${previousPath}` });
    return results;
  }
  if (!existsSync(absPath(currentPath))) {
    results.push({ ok: false, message: `Current OpenAPI spec not found: ${currentPath}` });
    return results;
  }

  try {
    const { breaking, additive, error } = runOasdiff(absPath(previousPath), absPath(currentPath), options);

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

function readCliContract(
  path: string,
  label: string,
): { commands?: CliCommand[]; errors: string[] } {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { errors: [`${label} is not valid JSON: ${(error as Error).message}`] };
  }
  if (!isRecord(value)) return { errors: [`${label} is not a JSON object`] };
  if (!Array.isArray(value.commands)) return { errors: [`${label} has no commands array`] };

  const commands: CliCommand[] = [];
  const errors: string[] = [];
  for (const [index, raw] of value.commands.entries()) {
    if (!isRecord(raw) || typeof raw.name !== "string" || raw.name.length === 0) {
      errors.push(`${label} command ${index} has no name`);
      continue;
    }
    const command: CliCommand = { name: raw.name };
    for (const key of ["flags", "args"] as const) {
      const list = raw[key];
      if (list === undefined) continue;
      if (!Array.isArray(list)) {
        errors.push(`${label} command "${raw.name}" ${key} is not an array`);
        continue;
      }
      const items: NamedSpec[] = [];
      for (const [itemIndex, item] of list.entries()) {
        if (!isRecord(item) || typeof item.name !== "string" || item.name.length === 0) {
          errors.push(`${label} command "${raw.name}" ${key}[${itemIndex}] has no name`);
          continue;
        }
        if (item.required !== undefined && typeof item.required !== "boolean") {
          errors.push(`${label} command "${raw.name}" ${key}[${itemIndex}] required is not a boolean`);
          continue;
        }
        items.push({ name: item.name, required: item.required as boolean | undefined });
      }
      command[key] = items;
    }
    commands.push(command);
  }
  return errors.length > 0 ? { errors } : { commands, errors };
}

/** Check CLI command schema compatibility. */
export function checkCliCompat(
  previousSchemaPath: string,
  currentSchemaPath: string,
): Result[] {
  if (!existsSync(absPath(previousSchemaPath))) {
    return [{ ok: false, message: `Previous CLI schema not found: ${previousSchemaPath}` }];
  }
  if (!existsSync(absPath(currentSchemaPath))) {
    return [{ ok: false, message: `Current CLI schema not found: ${currentSchemaPath}` }];
  }

  const previous = readCliContract(absPath(previousSchemaPath), "previous CLI schema");
  const current = readCliContract(absPath(currentSchemaPath), "current CLI schema");
  const errors = [...previous.errors, ...current.errors];
  if (errors.length > 0) {
    return errors.map((message) => ({ ok: false, message: `CLI: ${message}` }));
  }

  const results: Result[] = [];
  const prevCommands = previous.commands ?? [];
  const currCommands = current.commands ?? [];
  const prevCommandNames = new Set(prevCommands.map((command) => command.name));
  const currCommandNames = new Set(currCommands.map((command) => command.name));

  const removed = [...prevCommandNames].filter((name) => !currCommandNames.has(name));
  if (removed.length > 0) {
    results.push({ ok: false, message: `CLI: removed commands: ${removed.join(", ")}` });
  }

  // Check that existing commands haven't removed required flags/args
  for (const prevCmd of prevCommands) {
    const currCmd = currCommands.find((command) => command.name === prevCmd.name);
    if (!currCmd) continue;

    const prevFlags = new Set((prevCmd.flags ?? []).filter((flag) => flag.required).map((flag) => flag.name));
    const currFlags = new Set((currCmd.flags ?? []).filter((flag) => flag.required).map((flag) => flag.name));
    const removedRequiredFlags = [...prevFlags].filter((name) => !currFlags.has(name));
    if (removedRequiredFlags.length > 0) {
      results.push({
        ok: false,
        message: `CLI command "${prevCmd.name}": removed required flags: ${removedRequiredFlags.join(", ")}`,
      });
    }

    const prevArgs = new Set((prevCmd.args ?? []).filter((arg) => arg.required).map((arg) => arg.name));
    const currArgs = new Set((currCmd.args ?? []).filter((arg) => arg.required).map((arg) => arg.name));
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

  return results;
}

function readSdkContract(
  path: string,
  label: string,
): { contract?: SdkContract; errors: string[] } {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { errors: [`${label} is not valid JSON: ${(error as Error).message}`] };
  }
  if (!isRecord(value)) return { errors: [`${label} is not a JSON object`] };
  if (!isRecord(value.properties)) return { errors: [`${label} has no properties object`] };
  if (value.required !== undefined) {
    if (!Array.isArray(value.required)) return { errors: [`${label} required is not an array`] };
    if (value.required.some((entry) => typeof entry !== "string")) {
      return { errors: [`${label} required contains a non-string`] };
    }
  }
  return {
    contract: { properties: value.properties, required: value.required as string[] | undefined },
    errors: [],
  };
}

/** Check SDK schema compatibility. */
export function checkSdkCompat(
  previousSchemaPath: string,
  currentSchemaPath: string,
): Result[] {
  if (!existsSync(absPath(previousSchemaPath))) {
    return [{ ok: false, message: `Previous SDK schema not found: ${previousSchemaPath}` }];
  }
  if (!existsSync(absPath(currentSchemaPath))) {
    return [{ ok: false, message: `Current SDK schema not found: ${currentSchemaPath}` }];
  }

  const previous = readSdkContract(absPath(previousSchemaPath), "previous SDK schema");
  const current = readSdkContract(absPath(currentSchemaPath), "current SDK schema");
  const errors = [...previous.errors, ...current.errors];
  if (errors.length > 0) {
    return errors.map((message) => ({ ok: false, message: `SDK: ${message}` }));
  }

  const prev = previous.contract!;
  const curr = current.contract!;
  const results: Result[] = [];

  const prevRequired = new Set(prev.required ?? []);
  const currRequired = new Set(curr.required ?? []);
  const removedRequired = [...prevRequired].filter((field) => !currRequired.has(field));
  if (removedRequired.length > 0) {
    results.push({ ok: false, message: `SDK: removed required fields: ${removedRequired.join(", ")}` });
  }

  const prevProps = new Set(Object.keys(prev.properties));
  const currProps = new Set(Object.keys(curr.properties));
  const removedProps = [...prevProps].filter((prop) => !currProps.has(prop));
  if (removedProps.length > 0) {
    results.push({ ok: false, message: `SDK: removed properties: ${removedProps.join(", ")}` });
  }

  const addedProps = [...currProps].filter((prop) => !prevProps.has(prop));
  if (addedProps.length > 0) {
    results.push({ ok: true, message: `SDK: added properties (additive): ${addedProps.slice(0, 10).join(", ")}${addedProps.length > 10 ? "..." : ""}` });
  }

  if (results.length === 0) {
    results.push({ ok: true, message: "SDK: no breaking changes detected" });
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