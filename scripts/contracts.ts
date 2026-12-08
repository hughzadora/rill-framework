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

/**
 * An intentionally empty oasdiff config. Passing it as `--config` overrides
 * oasdiff's ambient `.oasdiff.yaml` lookup and the `OASDIFF_CONFIG` variable,
 * either of which could otherwise narrow or silence the comparison.
 */
const EMPTY_OASDIFF_CONFIG = join(ROOT, "scripts", "fixtures", "oasdiff-empty.yaml");

type NamedSpec = { name: string; required?: boolean; type?: string };
type CliCommand = { name: string; flags?: NamedSpec[]; args?: NamedSpec[] };
type SdkContract = { properties: Record<string, unknown>; required?: string[] };

/**
 * Run oasdiff and classify the change between two OpenAPI specs.
 *
 * `oasdiff breaking --fail-on ERR` exits non-zero when the newer spec breaks
 * the older one, and prints each breaking change as a JSON array. A spawn
 * failure (the binary is absent) is an error, never an empty pass.
 */
function describeOasdiffFinding(finding: Record<string, unknown>): string {
  const operation = typeof finding.operation === "string" ? finding.operation : "?";
  const path = typeof finding.path === "string" ? finding.path : "";
  return `${finding.id} at ${operation} ${path}: ${finding.text}`.trim();
}

/** Count `added` entries in oasdiff's structured diff. */
function collectAdditions(node: unknown, path: string, out: string[]): void {
  if (Array.isArray(node)) {
    for (const item of node) collectAdditions(item, path, out);
    return;
  }
  if (!isRecord(node)) return;
  for (const [key, value] of Object.entries(node)) {
    const next = path ? `${path}.${key}` : key;
    if (key === "added") {
      if (Array.isArray(value)) {
        for (const item of value) out.push(`${next}: ${typeof item === "string" ? item : JSON.stringify(item)}`);
      } else if (isRecord(value)) {
        for (const [kind, items] of Object.entries(value)) {
          if (Array.isArray(items)) {
            for (const item of items) out.push(`${next}.${kind}: ${typeof item === "string" ? item : JSON.stringify(item)}`);
          } else {
            out.push(`${next}.${kind}: ${typeof items === "string" ? items : JSON.stringify(items)}`);
          }
        }
      } else {
        out.push(`${next}: ${typeof value === "string" ? value : JSON.stringify(value)}`);
      }
      continue;
    }
    collectAdditions(value, next, out);
  }
}

/**
 * Run oasdiff and classify the change between two OpenAPI specs.
 *
 * `--fail-on ERR` exits 1 only when a level-3 (ERR) finding exists; level-2
 * (WARN) findings legitimately exit 0. The exit status is therefore checked
 * against the findings by severity, not against the raw finding count. A
 * missing or unknown level fails closed.
 *
 * Additive changes come from `diff --format json`, whose structured tree names
 * the added parameters and properties; the human-readable text diff includes
 * headers and separators and is not a change count.
 */
export function runOasdiff(
  previous: string,
  current: string,
  options: OasdiffOptions = {},
): { breaking: string[]; warnings: string[]; additive: string[]; error?: string } {
  const command = options.command ?? "oasdiff";
  const env = { ...process.env, ...options.env };
  const empty = { breaking: [], warnings: [], additive: [] };
  const result = spawnSync(
    command,
    ["breaking", "--fail-on", "ERR", "--format", "json", "--config", EMPTY_OASDIFF_CONFIG, previous, current],
    { encoding: "utf8", cwd: ROOT, env },
  );

  // Handle command not found or other spawn errors
  if (result.error || result.status === null) {
    return {
      ...empty,
      error: result.error?.message ?? "oasdiff command not found or failed to spawn",
    };
  }

  const stdout = (result.stdout ?? "").trim();
  if (!stdout.startsWith("[")) {
    return {
      ...empty,
      error: `oasdiff breaking produced no JSON array (exit ${result.status}): ${(result.stderr ?? "").trim() || stdout || "empty output"}`,
    };
  }

  let findings: unknown;
  try {
    findings = JSON.parse(stdout);
  } catch (error) {
    return { ...empty, error: `oasdiff breaking JSON parse failed: ${(error as Error).message}` };
  }
  if (!Array.isArray(findings)) {
    return { ...empty, error: "oasdiff breaking JSON is not an array" };
  }
  if (result.status !== 0 && result.status !== 1) {
    return {
      ...empty,
      error: `oasdiff breaking exited ${result.status}: ${(result.stderr ?? "").trim() || "unexpected oasdiff failure"}`,
    };
  }

  const breaking: string[] = [];
  const warnings: string[] = [];
  for (const [index, finding] of findings.entries()) {
    if (!isRecord(finding) || typeof finding.id !== "string" || finding.id.length === 0 || typeof finding.text !== "string") {
      return { ...empty, error: `oasdiff breaking finding ${index} has no id and text` };
    }
    if (typeof finding.level !== "number" || !Number.isInteger(finding.level) || finding.level < 1 || finding.level > 3) {
      return {
        ...empty,
        error: `oasdiff breaking finding ${index} has no level between 1 and 3; refusing to guess its severity`,
      };
    }
    if (finding.level >= 3) breaking.push(describeOasdiffFinding(finding));
    else if (finding.level === 2) warnings.push(describeOasdiffFinding(finding));
  }

  if (result.status === 0 && breaking.length > 0) {
    return {
      ...empty,
      error: `oasdiff exited 0 but reported ${breaking.length} ERR finding(s); the exit status and findings contradict each other`,
    };
  }
  if (result.status === 1 && breaking.length === 0) {
    return {
      ...empty,
      error: "oasdiff exited 1 but reported no ERR findings; the exit status and findings contradict each other",
    };
  }

  // Additive changes come from the structured diff, not the text report.
  const additiveResult = spawnSync(command, ["diff", "--format", "json", "--config", EMPTY_OASDIFF_CONFIG, previous, current], {
    encoding: "utf8",
    cwd: ROOT,
    env,
  });
  if (additiveResult.error || additiveResult.status === null) {
    return {
      ...empty,
      error: additiveResult.error?.message ?? "oasdiff diff failed to spawn",
    };
  }
  if (additiveResult.status !== 0) {
    return {
      ...empty,
      error: `oasdiff diff exited ${additiveResult.status}: ${(additiveResult.stderr ?? "").trim() || "unexpected diff failure"}`,
    };
  }

  const additiveOutput = (additiveResult.stdout ?? "").trim();
  if (additiveOutput === "") return { breaking, warnings, additive: [] };
  let additiveTree: unknown;
  try {
    additiveTree = JSON.parse(additiveOutput);
  } catch (error) {
    return { ...empty, error: `oasdiff diff JSON parse failed: ${(error as Error).message}` };
  }
  if (additiveTree !== null && !isRecord(additiveTree)) {
    return { ...empty, error: "oasdiff diff JSON is not an object" };
  }
  const additive: string[] = [];
  if (additiveTree !== null) collectAdditions(additiveTree, "", additive);

  return { breaking, warnings, additive };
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
    const { breaking, warnings, additive, error } = runOasdiff(absPath(previousPath), absPath(currentPath), options);

    if (error) {
      results.push({ ok: false, message: `oasdiff error: ${error}` });
      return results;
    }

    if (warnings.length > 0) {
      results.push({
        ok: true,
        message: `OpenAPI: ${warnings.length} non-blocking warning(s): ${warnings.join("; ")}`,
      });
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
        if (item.type !== undefined && typeof item.type !== "string") {
          errors.push(`${label} command "${raw.name}" ${key}[${itemIndex}] type is not a string`);
          continue;
        }
        items.push({
          name: item.name,
          required: item.required as boolean | undefined,
          type: item.type as string | undefined,
        });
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

    const prevFlags = new Map((prevCmd.flags ?? []).map((flag) => [flag.name, flag.required === true]));
    const currFlags = new Map((currCmd.flags ?? []).map((flag) => [flag.name, flag.required === true]));
    const removedRequiredFlags = [...prevFlags.entries()]
      .filter(([name, required]) => required && !currFlags.has(name))
      .map(([name]) => name);
    if (removedRequiredFlags.length > 0) {
      results.push({
        ok: false,
        message: `CLI command "${prevCmd.name}": removed required flags: ${removedRequiredFlags.join(", ")}`,
      });
    }
    // A required flag the command did not have before (or had as optional)
    // breaks every existing invocation that does not pass it. Relaxing a
    // required flag to optional is compatible and is not reported.
    const newlyRequiredFlags = [...currFlags.entries()]
      .filter(([name, required]) => required && prevFlags.get(name) !== true)
      .map(([name]) => name);
    if (newlyRequiredFlags.length > 0) {
      results.push({
        ok: false,
        message: `CLI command "${prevCmd.name}": newly required flags: ${newlyRequiredFlags.join(", ")}`,
      });
    }

    const prevArgs = new Map((prevCmd.args ?? []).map((arg) => [arg.name, arg.required === true]));
    const currArgs = new Map((currCmd.args ?? []).map((arg) => [arg.name, arg.required === true]));
    const removedRequiredArgs = [...prevArgs.entries()]
      .filter(([name, required]) => required && !currArgs.has(name))
      .map(([name]) => name);
    if (removedRequiredArgs.length > 0) {
      results.push({
        ok: false,
        message: `CLI command "${prevCmd.name}": removed required args: ${removedRequiredArgs.join(", ")}`,
      });
    }
    const newlyRequiredArgs = [...currArgs.entries()]
      .filter(([name, required]) => required && prevArgs.get(name) !== true)
      .map(([name]) => name);
    if (newlyRequiredArgs.length > 0) {
      results.push({
        ok: false,
        message: `CLI command "${prevCmd.name}": newly required args: ${newlyRequiredArgs.join(", ")}`,
      });
    }
    const changedTypes = (kind: "flags" | "args"): string[] => {
      const prev = new Map((prevCmd[kind] ?? []).map((spec) => [spec.name, spec.type]));
      const curr = new Map((currCmd[kind] ?? []).map((spec) => [spec.name, spec.type]));
      return [...prev.entries()]
        .filter(([name, type]) => type !== undefined && curr.has(name) && curr.get(name) !== type)
        .map(([name, type]) => `${name}: ${type} -> ${curr.get(name) ?? "unspecified"}`);
    };
    const changedFlagTypes = changedTypes("flags");
    if (changedFlagTypes.length > 0) {
      results.push({
        ok: false,
        message: `CLI command "${prevCmd.name}": changed flag types: ${changedFlagTypes.join(", ")}`,
      });
    }
    const changedArgTypes = changedTypes("args");
    if (changedArgTypes.length > 0) {
      results.push({
        ok: false,
        message: `CLI command "${prevCmd.name}": changed arg types: ${changedArgTypes.join(", ")}`,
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
  for (const [name, schema] of Object.entries(value.properties)) {
    if (!isRecord(schema)) return { errors: [`${label} property "${name}" is not a JSON object`] };
    if (schema.type !== undefined) {
      const union = Array.isArray(schema.type)
        && schema.type.length > 0
        && schema.type.every((type) => typeof type === "string");
      if (typeof schema.type !== "string" && !union) {
        return { errors: [`${label} property "${name}" type is not a string or string array`] };
      }
    }
  }
  return {
    contract: { properties: value.properties, required: value.required as string[] | undefined },
    errors: [],
  };
}

const schemaType = (schema: unknown): string | undefined => {
  if (!isRecord(schema)) return undefined;
  if (typeof schema.type === "string") return schema.type;
  if (Array.isArray(schema.type) && schema.type.length > 0 && schema.type.every((type) => typeof type === "string")) {
    return [...schema.type].sort().join("|");
  }
  return undefined;
};

const changedSchemaTypes = (previous: Record<string, unknown>, current: Record<string, unknown>): string[] =>
  Object.entries(previous)
    .filter(([name, schema]) => {
      const type = schemaType(schema);
      return type !== undefined && Object.hasOwn(current, name) && schemaType(current[name]) !== type;
    })
    .map(([name, schema]) => `${name}: ${schemaType(schema)} -> ${schemaType(current[name]) ?? "unspecified"}`);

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
  const currProps = new Set(Object.keys(curr.properties));
  // A required field that became optional but still exists is a compatible
  // relaxation; a required field that disappeared is breaking (and is also
  // reported below as a removed property).
  const removedRequired = [...prevRequired].filter(
    (field) => !currRequired.has(field) && !currProps.has(field),
  );
  if (removedRequired.length > 0) {
    results.push({ ok: false, message: `SDK: removed required fields: ${removedRequired.join(", ")}` });
  }

  const newlyRequired = [...currRequired].filter((field) => !prevRequired.has(field));
  if (newlyRequired.length > 0) {
    results.push({ ok: false, message: `SDK: newly required properties: ${newlyRequired.join(", ")}` });
  }
  const prevProps = new Set(Object.keys(prev.properties));
  const removedProps = [...prevProps].filter((prop) => !currProps.has(prop));
  if (removedProps.length > 0) {
    results.push({ ok: false, message: `SDK: removed properties: ${removedProps.join(", ")}` });
  }

  const changedTypes = changedSchemaTypes(prev.properties, curr.properties);
  if (changedTypes.length > 0) {
    results.push({ ok: false, message: `SDK: changed property types: ${changedTypes.join(", ")}` });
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