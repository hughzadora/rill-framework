/**
 * Contract compatibility checking.
 *
 * Uses oasdiff for OpenAPI contract diffing and breaking change detection.
 * For CLI/SDK boundaries, compares the declared command and property shapes.
 *
 * Shared by the repository's own gate (`scripts/contracts.ts`) and the
 * packaged `rill-quality` bin. Nothing here assumes a repository layout: the
 * caller passes the root the paths resolve from and the oasdiff command.
 */
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import Ajv2020 from "ajv/dist/2020";

const PACKAGE_ROOT = resolve(import.meta.dir, "../..");

export type Result = { ok: boolean; message: string };

/**
 * A consumer contract document. Paths resolve from the runner's root; an
 * unknown boundary or key is a config error rather than a silent skip.
 */
export type QualityContractConfig = {
  schema_version: 1;
  openapi?: { previous: string; current: string };
  cli?: { previous: string; current: string };
  sdk?: { previous: string; current: string };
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

/** Repository-relative paths resolve from `root`; absolute paths are used as given. */
function absPath(root: string, path: string): string {
  return isAbsolute(path) ? path : join(root, path);
}

export type OasdiffOptions = {
  /** Directory relative paths resolve from; defaults to the current directory. */
  root?: string;
  env?: NodeJS.ProcessEnv;
  command?: string;
  /** An empty oasdiff config; defaults to the one shipped with this package. */
  emptyConfig?: string;
};

/**
 * An intentionally empty oasdiff config. Passing it as `--config` overrides
 * oasdiff's ambient `.oasdiff.yaml` lookup and the `OASDIFF_CONFIG` variable,
 * either of which could otherwise narrow or silence the comparison.
 */
const EMPTY_OASDIFF_CONFIG = join(PACKAGE_ROOT, "quality", "oasdiff-empty.yaml");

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
  const root = options.root ?? process.cwd();
  const emptyConfig = options.emptyConfig ?? EMPTY_OASDIFF_CONFIG;
  const env = { ...process.env, ...options.env };
  const empty = { breaking: [], warnings: [], additive: [] };
  const result = spawnSync(
    command,
    ["breaking", "--fail-on", "ERR", "--format", "json", "--config", emptyConfig, previous, current],
    { encoding: "utf8", cwd: root, env },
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
  const additiveResult = spawnSync(command, ["diff", "--format", "json", "--config", emptyConfig, previous, current], {
    encoding: "utf8",
    cwd: root,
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
  const root = options.root ?? process.cwd();
  const results: Result[] = [];

  if (!existsSync(absPath(root, previousPath))) {
    results.push({ ok: false, message: `Previous OpenAPI spec not found: ${previousPath}` });
    return results;
  }
  if (!existsSync(absPath(root, currentPath))) {
    results.push({ ok: false, message: `Current OpenAPI spec not found: ${currentPath}` });
    return results;
  }

  try {
    const { breaking, warnings, additive, error } = runOasdiff(
      absPath(root, previousPath),
      absPath(root, currentPath),
      { ...options, root },
    );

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
  options: Pick<OasdiffOptions, "root"> = {},
): Result[] {
  const root = options.root ?? process.cwd();
  if (!existsSync(absPath(root, previousSchemaPath))) {
    return [{ ok: false, message: `Previous CLI schema not found: ${previousSchemaPath}` }];
  }
  if (!existsSync(absPath(root, currentSchemaPath))) {
    return [{ ok: false, message: `Current CLI schema not found: ${currentSchemaPath}` }];
  }

  const previous = readCliContract(absPath(root, previousSchemaPath), "previous CLI schema");
  const current = readCliContract(absPath(root, currentSchemaPath), "current CLI schema");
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
  options: Pick<OasdiffOptions, "root"> = {},
): Result[] {
  const root = options.root ?? process.cwd();
  if (!existsSync(absPath(root, previousSchemaPath))) {
    return [{ ok: false, message: `Previous SDK schema not found: ${previousSchemaPath}` }];
  }
  if (!existsSync(absPath(root, currentSchemaPath))) {
    return [{ ok: false, message: `Current SDK schema not found: ${currentSchemaPath}` }];
  }

  const previous = readSdkContract(absPath(root, previousSchemaPath), "previous SDK schema");
  const current = readSdkContract(absPath(root, currentSchemaPath), "current SDK schema");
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

/**
 * Read and validate a consumer contract document.
 *
 * A missing file, malformed JSON, an unknown boundary, or a boundary without
 * both paths is an error: a config the runner cannot fully understand must not
 * silently check less than it was asked to.
 */
export function readQualityContractConfig(
  path: string,
): { config?: QualityContractConfig; error?: string } {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { error: `contract config ${path} is unreadable: ${(error as Error).message}` };
  }
  if (!isRecord(value)) return { error: `contract config ${path} is not a JSON object` };
  if (value.schema_version !== 1) {
    return { error: `contract config ${path} schema_version must be 1` };
  }
  const allowed = new Set(["schema_version", "openapi", "cli", "sdk"]);
  const unknown = Object.keys(value).filter((key) => !allowed.has(key));
  if (unknown.length > 0) {
    return { error: `contract config ${path} has unknown keys: ${unknown.join(", ")}` };
  }

  const config: QualityContractConfig = { schema_version: 1 };
  for (const boundary of ["openapi", "cli", "sdk"] as const) {
    const raw = value[boundary];
    if (raw === undefined) continue;
    if (!isRecord(raw)) return { error: `contract config ${path} ${boundary} is not an object` };
    const extra = Object.keys(raw).filter((key) => key !== "previous" && key !== "current");
    if (extra.length > 0) {
      return { error: `contract config ${path} ${boundary} has unknown keys: ${extra.join(", ")}` };
    }
    if (typeof raw.previous !== "string" || raw.previous.length === 0) {
      return { error: `contract config ${path} ${boundary} has no previous path` };
    }
    if (typeof raw.current !== "string" || raw.current.length === 0) {
      return { error: `contract config ${path} ${boundary} has no current path` };
    }
    config[boundary] = { previous: raw.previous, current: raw.current };
  }
  if (config.openapi === undefined && config.cli === undefined && config.sdk === undefined) {
    return { error: `contract config ${path} declares no openapi, cli, or sdk boundary` };
  }
  return { config };
}

/**
 * Run every boundary a consumer contract document declares.
 *
 * Paths in the document resolve from `options.root`; a missing spec or schema
 * is a failed check, never a skipped one.
 */
export function checkQualityContracts(
  configPath: string,
  options: OasdiffOptions = {},
): { groups?: Array<[string, Result[]]>; error?: string } {
  const read = readQualityContractConfig(configPath);
  if (read.error || !read.config) return { error: read.error ?? "contract config is empty" };
  const config = read.config;
  const root = options.root ?? process.cwd();
  const groups: Array<[string, Result[]]> = [];
  if (config.openapi) {
    groups.push([
      "openapi",
      checkOpenApiCompat(config.openapi.previous, config.openapi.current, false, { ...options, root }),
    ]);
  }
  if (config.cli) {
    groups.push(["cli", checkCliCompat(config.cli.previous, config.cli.current, { root })]);
  }
  if (config.sdk) {
    groups.push(["sdk", checkSdkCompat(config.sdk.previous, config.sdk.current, { root })]);
  }
  return { groups };
}
