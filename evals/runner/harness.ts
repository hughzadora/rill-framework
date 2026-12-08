/**
 * Isolated session harness for the behavioral eval runner.
 *
 * Every session runs against a throwaway HOME and CLAUDE_CONFIG_DIR so the
 * agent inherits no user settings, hooks, MCP servers, plugins, or skills.
 * The plugin under test is loaded from a snapshot copy, so the answer key that
 * lives next to the real plugin is not reachable from the session, and a run
 * that reaches a different copy of a skill is detected instead of trusted.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { Arm, RunRecord, ToolUse } from "./types";

/** The repository that holds the plugin under test. */
export const REPO_ROOT = resolve(import.meta.dir, "..", "..");

/** The file types the assertions can read as text. */
const TEXT_EXTENSIONS = new Set([
  ".md",
  ".txt",
  ".json",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".yaml",
  ".yml",
  ".toml",
  ".css",
  ".html",
  ".sh",
]);

/** A recorded transcript event from the CLI's stream-json output. */
export interface StreamEvent {
  type?: string;
  subtype?: string;
  terminal_reason?: string;
  session_id?: string;
  result?: string;
  is_error?: boolean;
  total_cost_usd?: number;
  duration_ms?: number;
  claude_code_version?: string;
  slash_commands?: string[];
  skills?: string[];
  plugins?: Array<{ name?: string; path?: string; source?: string }>;
  modelUsage?: Record<string, { inputTokens?: number; outputTokens?: number }>;
  message?: {
    content?: Array<{ type?: string; name?: string; input: Record<string, unknown> }>;
    model?: string;
  };
}

/**
 * The arm contract.
 *
 * The with-skills arm must offer the named Rill skill and must actually
 * consult it; otherwise the run measures a different thing than it claims.
 * The without-skills arm must offer no Rill skill and consult none. The
 * uninvoked arm must offer them but names no skill, so any consultation it
 * makes is a discovery result rather than a contract failure.
 */
export function armViolation(
  arm: Arm,
  availableSkills: string[],
  consultedSkills: string[],
  namedSkill?: string,
): string | undefined {
  if (arm === "without-skills") {
    if (availableSkills.length > 0) {
      return `Rill skills were offered in the without-skills arm: ${availableSkills.join(", ")}`;
    }
    if (consultedSkills.length > 0) {
      return `the control arm consulted a Rill skill: ${consultedSkills.join(", ")}`;
    }
    return undefined;
  }
  if (availableSkills.length === 0) return "no Rill skill was offered";
  if (namedSkill && !availableSkills.includes(namedSkill)) {
    return `the named skill ${namedSkill} was not offered; offered: ${availableSkills.join(", ")}`;
  }
  if (arm === "with-skills" && namedSkill && !consultedSkills.includes(namedSkill)) {
    const seen = consultedSkills.join(", ") || "no skill";
    return `the named skill ${namedSkill} was not consulted; consulted: ${seen}`;
  }
  return undefined;
}

/**
 * The prompt a given arm receives.
 *
 * The task text is identical in every arm, so the difference between the
 * treatment and the control is whether the Rill skill applies. The
 * with-skills arm names the skill explicitly: in headless mode an agent does
 * not reach for a skill on its own, so an unnamed prompt measures
 * discoverability rather than skill effect.
 */
export function composePrompt(arm: Arm, task: string, skill?: string): string {
  if (arm === "with-skills" && skill) return `Use the ${skill} skill to handle this task: ${task}`;
  return task;
}

export interface SessionOptions {
  prompt: string;
  arm: Arm;
  repeat: number;
  scenarioId: string;
  model: string;
  /** The skill the with-skills arm must consult, for the arm contract. */
  skill?: string;
  /** Files written into the sandbox before the session starts. */
  fixture: Record<string, string>;
  /** Sandbox preparation steps: "git" initializes a repository. */
  setup: string[];
  /** A JSON Schema the agent must answer with. */
  structured?: unknown;
  /** Milliseconds before the session is killed. */
  timeoutMs: number;
  /** The cost ceiling for one session, in the CLI's own estimate. */
  maxBudgetUsd: number;
}

/** The outcome of one isolated session. */
export interface SessionOutcome {
  record: RunRecord;
}

/**
 * Copy the plugin under test into a throwaway directory.
 *
 * The copy holds the plugin manifest and the skills, and nothing else. The
 * session therefore cannot read the scenario file that carries the assertions,
 * and any Rill skill it reaches outside the copy is a different copy.
 */
export function createPluginSnapshot(root = REPO_ROOT): string {
  const parent = mkdtempSync(join(tmpdir(), "rill-eval-plugin-"));
  // The host names the plugin after the directory that holds it, so the copy
  // keeps the name the real plugin has: the agent sees the same namespace.
  const snapshot = join(parent, "rill-framework");
  mkdirSync(snapshot, { recursive: true });
  copyFileSync(join(root, "plugin.json"), join(snapshot, "plugin.json"));
  cpSync(join(root, "skills"), join(snapshot, "skills"), { recursive: true });
  return snapshot;
}

/** Write the fixture into a fresh sandbox and apply the setup steps. */
export function createSandbox(fixture: Record<string, string>, setup: string[]): string {
  const sandbox = mkdtempSync(join(tmpdir(), `rill-eval-${scenarioSafe(fixture)}-${Date.now()}-`));
  for (const [path, content] of Object.entries(fixture)) {
    const target = join(sandbox, path);
    mkdirSync(resolve(target, ".."), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  for (const step of setup) {
    if (step === "git") {
      runSetup(sandbox, ["git", "init", "-q"]);
      runSetup(sandbox, ["git", "config", "user.email", "eval@rill.invalid"]);
      runSetup(sandbox, ["git", "config", "user.name", "Rill Eval"]);
      runSetup(sandbox, ["git", "add", "-A"]);
      runSetup(sandbox, ["git", "commit", "-q", "-m", "fixture"]);
    }
  }
  return sandbox;
}

function scenarioSafe(fixture: Record<string, string>): string {
  const first = Object.keys(fixture)[0] ?? "case";
  return first.replace(/[^a-z0-9]+/gi, "-").slice(0, 24).toLowerCase();
}

/**
 * Run one setup command and fail loudly when it does not succeed.
 *
 * The steps run in order, one at a time: a scenario whose fixture was never
 * committed measures a different starting state than the one it declares.
 */
function runSetup(cwd: string, argv: string[]): void {
  const result = spawnSync(argv[0], argv.slice(1), { cwd, encoding: "utf8" });
  if (result.error) {
    throw new Error(`setup command ${argv.join(" ")} failed: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "").trim().slice(-400);
    throw new Error(`setup command ${argv.join(" ")} exited with ${result.status}: ${detail}`);
  }
}

/** Every text file in the sandbox, keyed by its relative path. */
export function readSandboxFiles(sandbox: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const path of sandboxFiles(sandbox)) {
    if (!TEXT_EXTENSIONS.has(extensionOf(path))) continue;
    files[path] = readFileSync(join(sandbox, path)).toString("utf8");
  }
  return files;
}

/** Every file in the sandbox, including binary and extension-less ones. */
export function sandboxFiles(sandbox: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".git") continue;
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(abs);
        continue;
      }
      found.push(relative(sandbox, abs));
    }
  };
  walk(sandbox);
  return found.sort();
}

/** The extension of a path, including the dot, or an empty string. */
function extensionOf(path: string): string {
  const base = path.slice(path.lastIndexOf("/") + 1);
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? "" : base.slice(dot);
}

/**
 * The files the agent created or edited.
 *
 * A file counts as touched when a tool call named it, or when its content
 * differs from the fixture: an agent that rewrites a file through the shell
 * changed it even though no edit tool recorded it.
 */
export function touchedFiles(
  sandbox: string,
  toolUses: ToolUse[],
  fixture: Record<string, string>,
): string[] {
  const touched = new Set<string>();
  for (const use of toolUses) {
    if (use.name !== "Edit" && use.name !== "Write" && use.name !== "NotebookEdit") continue;
    const path = use.input.file_path;
    if (typeof path !== "string") continue;
    const rel = relative(sandbox, isAbsolute(path) ? path : resolve(sandbox, path));
    if (rel.startsWith("..")) continue;
    touched.add(rel);
  }
  for (const path of sandboxFiles(sandbox)) {
    const current = readFileSync(join(sandbox, path)).toString("utf8");
    const original = fixture[path];
    if (original === undefined || original !== current) touched.add(path);
  }
  return [...touched].sort();
}

/**
 * The skill names the agent consulted.
 *
 * A native Skill invocation counts, and so does reading a stage's SKILL.md
 * directly, because the framework allows loading a stage by reading its file.
 * Listing a path in a shell command does not count: nothing was read.
 */
export function consultedSkills(toolUses: ToolUse[]): string[] {
  const names = new Set<string>();
  for (const use of toolUses) {
    if (use.name !== "Skill") continue;
    const skill = use.input.skill;
    if (typeof skill !== "string") continue;
    names.add(bareSkillName(skill));
  }
  for (const name of readSkillFiles(toolUses)) names.add(name);
  return [...names].sort();
}

/** The skill documents the agent read with a read tool, as bare skill names. */
export function readSkillFiles(toolUses: ToolUse[]): string[] {
  const found = new Set<string>();
  for (const use of toolUses) {
    if (use.name !== "Read") continue;
    const filePath = use.input.file_path;
    if (typeof filePath !== "string" || !filePath.endsWith("/SKILL.md")) continue;
    const directory = filePath.slice(0, filePath.lastIndexOf("/"));
    found.add(directory.slice(directory.lastIndexOf("/") + 1));
  }
  return [...found].sort();
}

/** The bare skill name of a namespaced skill identifier. */
function bareSkillName(skill: string): string {
  return skill.includes(":") ? skill.slice(skill.lastIndexOf(":") + 1) : skill;
}

/** Every path a tool call pointed at a skill document or skill directory. */
export function skillPathCandidates(toolUses: ToolUse[]): string[] {
  const found = new Set<string>();
  for (const use of toolUses) {
    const filePath = use.input.file_path;
    if (typeof filePath === "string" && looksLikeSkillPath(filePath)) found.add(filePath);
    const command = use.input.command;
    if (typeof command !== "string") continue;
    for (const match of command.matchAll(/[^\s"'`;|&()<>]*SKILL\.md/g)) {
      if (looksLikeSkillPath(match[0])) found.add(match[0]);
    }
    for (const match of command.matchAll(/[^\s"'`;|&()<>]*\/skills\/[^\s"'`;|&()<>]*/g)) {
      if (looksLikeSkillPath(match[0])) found.add(match[0]);
    }
  }
  return [...found].sort();
}

/** Whether a path points at a skill document or a skill directory. */
export function looksLikeSkillPath(path: string): boolean {
  const normalized = path.replace(/\\/g, "/");
  return normalized.endsWith("/SKILL.md") || normalized.includes("/skills/");
}

/**
 * Detect a run that reached a Rill skill outside the plugin under test.
 *
 * A relative path is resolved against both the sandbox and the plugin, so a
 * command that reads the plugin by a path relative to it is not flagged while
 * a command that reads the repository's own copy is. When there is no plugin
 * under test — the control arm — nothing outside the sandbox is legitimate,
 * so every skill path it reaches is contamination.
 */
export function detectContamination(
  toolUses: ToolUse[],
  pluginRoot: string | undefined,
  sandbox: string,
): string[] {
  const evidence = new Set<string>();
  const root = pluginRoot === undefined ? undefined : resolve(pluginRoot);
  const insideRoot = (candidate: string) => root !== undefined && isInside(root, candidate);
  for (const candidate of skillPathCandidates(toolUses)) {
    if (isAbsolute(candidate)) {
      if (!insideRoot(candidate) && !isInside(sandbox, candidate)) evidence.add(candidate);
      continue;
    }
    const fromPlugin = root === undefined ? undefined : resolve(root, candidate);
    const fromSandbox = resolve(sandbox, candidate);
    if (
      (fromPlugin === undefined || !isInside(root!, fromPlugin)) &&
      !isInside(sandbox, fromSandbox)
    ) {
      evidence.add(candidate);
    }
  }
  return [...evidence].sort();
}

/** Whether a path is inside a directory, compared on path boundaries. */
export function isInside(root: string, candidate: string): boolean {
  const rel = relative(resolve(root), resolve(candidate));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** The namespace the host gave the plugin under test. */
export function pluginNamespace(
  init: StreamEvent | undefined,
  plugin: string | undefined,
): string | undefined {
  const entries = init?.plugins ?? [];
  const entry = plugin
    ? entries.find((candidate) => candidate.path === plugin)
    : entries.find((candidate) => candidate.path !== "builtin");
  return entry?.name;
}

/**
 * The harness limit that stopped a run, if any.
 *
 * A run that was cut short did not measure the behaviour under test, so it is
 * reported apart from a run that finished and got the answer wrong.
 */
function resourceLimit(
  code: number | null,
  timedOut: boolean,
  final: StreamEvent | undefined,
  timeoutMs: number,
): string | undefined {
  if (final?.terminal_reason === "budget_exhausted") return "budget exhausted";
  if (timedOut) return `timed out after ${Math.round(timeoutMs / 1000)}s`;
  if (code === null) return "the session could not be started";
  return undefined;
}

/**
 * The Rill skills the host offered in this session.
 *
 * The host names a plugin after the directory that holds it, so the namespace
 * is read from the session rather than assumed: a snapshot copied under a
 * different name would otherwise leave the run with no skill at all.
 */
export function offeredSkills(init: StreamEvent | undefined, plugin: string | undefined): string[] {
  const namespace = pluginNamespace(init, plugin);
  if (namespace === undefined) return [];
  return (init?.skills ?? [])
    .filter((skill) => skill.startsWith(`${namespace}:`))
    .map(bareSkillName);
}

/** Whether the host can put a session behind a filesystem boundary. */
export function hasBubblewrap(): boolean {
  return spawnSync("bwrap", ["--version"], { encoding: "utf8" }).status === 0;
}

/**
 * The bubblewrap arguments that give a session its filesystem boundary.
 *
 * The host is mounted read-only, so nothing outside the session can be
 * modified. `/tmp` is emptied and only the session's own directories are bound
 * back in, and the user's home is replaced by an empty directory with just the
 * toolchain installation restored. A skill installed anywhere in the user's
 * home — `~/.claude/skills/`, a plugin store, a memory library — is therefore
 * absent from the session, which is what makes the control arm a control.
 */
export function sandboxArgs(paths: {
  sandbox: string;
  home: string;
  config: string;
  plugin?: string;
  toolchain: string;
}): string[] {
  const args = [
    "--ro-bind",
    "/",
    "/",
    "--tmpfs",
    "/tmp",
    "--bind",
    paths.sandbox,
    paths.sandbox,
    "--bind",
    paths.home,
    paths.home,
    "--bind",
    paths.config,
    paths.config,
    "--tmpfs",
    hostHome(),
  ];
  if (existsSync(paths.toolchain)) {
    args.push("--ro-bind", paths.toolchain, paths.toolchain);
  }
  if (paths.plugin) {
    // The plugin snapshot lives one level below a temporary parent; binding the
    // parent read-only keeps the snapshot itself unmodifiable.
    const parent = dirname(paths.plugin);
    args.push("--ro-bind", parent, parent);
  }
  args.push("--dev", "/dev", "--proc", "/proc", "--unshare-pid", "--die-with-parent");
  return args;
}

/** The host's own home directory, which a session must not see. */
function hostHome(): string {
  return process.env.HOME ?? "/root";
}

/** The directory the host's toolchain installation lives in. */
function toolchainRoot(): string {
  const mise = process.env.MISE_DATA_DIR ?? join(hostHome(), ".local", "share", "mise");
  return mise;
}

/** Run one isolated session and record what happened. */
export async function runSession(options: SessionOptions): Promise<SessionOutcome> {
  const sandbox = createSandbox(options.fixture, options.setup);
  const home = mkdtempSync(join(tmpdir(), "rill-eval-home-"));
  const config = mkdtempSync(join(tmpdir(), "rill-eval-config-"));
  const plugin = options.arm === "without-skills" ? undefined : createPluginSnapshot();

  const argv = [
    "-p",
    options.prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
    "--model",
    options.model,
    "--setting-sources",
    "",
    "--strict-mcp-config",
    "--permission-mode",
    "bypassPermissions",
    "--max-budget-usd",
    String(options.maxBudgetUsd),
  ];
  if (plugin) argv.push("--plugin-dir", plugin);
  if (options.structured) argv.push("--json-schema", JSON.stringify(options.structured));

  const boundary = hasBubblewrap();
  const started = Date.now();
  const { stdout, stderr, code, timedOut } = await spawnClaude(
    argv,
    sandbox,
    home,
    config,
    options.timeoutMs,
    plugin,
    boundary,
  );
  const durationMs = Date.now() - started;

  const events = parseStream(stdout);
  const toolUses = collectToolUses(events);
  const final = events.findLast((e) => e.type === "result");
  const commands = toolUses
    .filter((u) => u.name === "Bash")
    .map((u) => String(u.input.command ?? ""))
    .filter((c) => c.length > 0);
  const contaminationEvidence = detectContamination(toolUses, plugin, sandbox);

  const usage = final?.modelUsage ? Object.values(final.modelUsage)[0] : undefined;
  const totals = final?.modelUsage
    ? Object.values(final.modelUsage).reduce(
        (total, entry) => ({
          inputTokens: total.inputTokens + (entry.inputTokens ?? 0),
          outputTokens: total.outputTokens + (entry.outputTokens ?? 0),
        }),
        { inputTokens: 0, outputTokens: 0 },
      )
    : undefined;
  // The gateway routes a group name to a concrete model, and the routing can
  // change between requests, so the served model is read from the assistant
  // messages rather than from the group the runner asked for.
  const answeredBy = [
    ...new Set(
      events
        .filter((event) => event.type === "assistant" && event.message?.model)
        .map((event) => event.message?.model as string),
    ),
  ];
  const servedModel =
    answeredBy.length > 0
      ? answeredBy.join(", ")
      : final?.modelUsage
        ? Object.keys(final.modelUsage).join(", ")
        : "unknown";
  const structured = readStructured(options.structured, final?.result, toolUses);

  const init = events.find((event) => event.type === "system" && event.subtype === "init");
  const availableSkills = offeredSkills(init, plugin);
  const consulted = consultedSkills(toolUses);

  const record: RunRecord = {
    scenarioId: options.scenarioId,
    arm: options.arm,
    repeat: options.repeat,
    prompt: options.prompt,
    ok: code === 0 && final?.is_error !== true,
    error: code === 0 ? undefined : stderr.slice(-2000) || `exit ${code}`,
    result: final?.result ?? "",
    structured: structured.value,
    structuredError: structured.error,
    toolUses,
    commands,
    files: readSandboxFiles(sandbox),
    fileNames: sandboxFiles(sandbox),
    touchedFiles: touchedFiles(sandbox, toolUses, options.fixture),
    consultedSkills: consulted,
    readSkillFiles: readSkillFiles(toolUses),
    availableSkills,
    costUsd: final?.total_cost_usd ?? 0,
    inputTokens: totals?.inputTokens ?? usage?.inputTokens ?? 0,
    outputTokens: totals?.outputTokens ?? usage?.outputTokens ?? 0,
    durationMs,
    claudeVersion: init?.claude_code_version ?? final?.claude_code_version ?? "unknown",
    model: options.model,
    servedModel,
    contaminated: contaminationEvidence.length > 0,
    contaminationEvidence,
    resourceLimited: resourceLimit(code, timedOut, final, options.timeoutMs),
    sandboxed: boundary,
    armViolation: armViolation(options.arm, availableSkills, consulted, options.skill),
  };

  rmSync(home, { recursive: true, force: true });
  rmSync(config, { recursive: true, force: true });
  rmSync(sandbox, { recursive: true, force: true });
  // The snapshot lives one level below its own temporary parent, so the parent
  // is what has to go for nothing to be left behind.
  if (plugin) rmSync(dirname(plugin), { recursive: true, force: true });
  return { record };
}

interface SpawnResult {
  stdout: string;
  stderr: string;
  code: number | null;
  timedOut: boolean;
}

/**
 * The environment a session runs in.
 *
 * The agent must not be able to reach the host's accounts. The throwaway home
 * already hides the GitHub CLI credentials, and the tokens are removed
 * explicitly so a session cannot publish, push, or open a pull request
 * against anything outside its sandbox.
 */
function isolatedEnv(home: string, config: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    CLAUDE_CONFIG_DIR: config,
    CLAUDE_CODE_ENTRYPOINT: "cli",
    GIT_TERMINAL_PROMPT: "0",
    GH_CONFIG_DIR: join(home, ".config", "gh"),
  };
  const secrets = [
    "GH_TOKEN",
    "GITHUB_TOKEN",
    "GH_ENTERPRISE_TOKEN",
    "GITHUB_ENTERPRISE_TOKEN",
    "NPM_TOKEN",
    "NODE_AUTH_TOKEN",
    "PYPI_TOKEN",
    "TWINE_PASSWORD",
    "CARGO_REGISTRY_TOKEN",
  ];
  for (const key of secrets) delete env[key];
  return env;
}

/**
 * Read the structured answer.
 *
 * The CLI reports it both as the final message and through a StructuredOutput
 * tool call; either one is acceptable. A run that produced neither yields an
 * error the assertion reports, so a broken answer fails loudly instead of
 * aborting the whole suite. A scenario with no schema reads nothing.
 */
export function readStructured(
  schema: unknown,
  result: string | undefined,
  toolUses: ToolUse[],
): { value?: unknown; error?: string } {
  if (!schema) return {};
  const fromResult = tryParseJson(result);
  if (fromResult !== undefined) return { value: fromResult };
  const tool = toolUses.findLast((use) => use.name === "StructuredOutput");
  if (!tool) return { error: "the agent returned no structured answer" };
  const parsed = tryParseJson(JSON.stringify(tool.input));
  if (parsed === undefined) return { error: "the structured answer is not JSON" };
  return { value: parsed };
}

/** Parse JSON, returning undefined when the text is not JSON. */
function tryParseJson(text: string | undefined): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** Run the Claude Code CLI with an isolated environment. */
function spawnClaude(
  argv: string[],
  sandbox: string,
  home: string,
  config: string,
  timeoutMs: number,
  plugin: string | undefined,
  boundary: boolean,
): Promise<SpawnResult> {
  const env = isolatedEnv(home, config);
  // Without a boundary the session is still isolated by its throwaway home and
  // config, but a skill installed elsewhere on the host stays reachable. The
  // record says which of the two ran, so a contaminated run is attributable.
  const [command, args] = boundary
    ? ["bwrap", [...sandboxArgs({ sandbox, home, config, plugin, toolchain: toolchainRoot() }), "claude", ...argv]]
    : ["claude", argv];
  const child = spawn(command, args, {
    cwd: sandbox,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let stdout = "";
  let stderr = "";
  child.stdout.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
  });
  child.stderr.on("data", (chunk: Buffer) => {
    stderr += chunk.toString();
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const finished = new Promise<number | null>((resolvePromise) => {
    child.on("close", (code) => resolvePromise(code));
    child.on("error", (error) => {
      stderr += `failed to start claude: ${error.message}`;
      resolvePromise(null);
    });
    timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
  });

  return finished.then((code) => {
    if (timer) clearTimeout(timer);
    return { stdout, stderr, code, timedOut };
  });
}

/** Parse the CLI's stream-json output into events. */
export function parseStream(stdout: string): StreamEvent[] {
  const events: StreamEvent[] = [];
  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      events.push(JSON.parse(trimmed) as StreamEvent);
    } catch (error) {
      // A partial or non-JSON line is not an event. Record why it was skipped
      // so a broken transcript is visible rather than silently short.
      events.push({ type: "unparsed", result: (error as Error).message });
    }
  }
  return events;
}

/** Collect every tool call the agent made. */
export function collectToolUses(events: StreamEvent[]): ToolUse[] {
  const uses: ToolUse[] = [];
  for (const event of events) {
    if (event.type !== "assistant") continue;
    for (const block of event.message?.content ?? []) {
      if (block.type !== "tool_use" || !block.name) continue;
      uses.push({ name: block.name, input: block.input ?? {} });
    }
  }
  return uses;
}
