/**
 * Isolated session harness for the behavioral eval runner.
 *
 * Every session runs against a throwaway HOME and CLAUDE_CONFIG_DIR so the
 * agent inherits no user settings, hooks, MCP servers, plugins, or skills.
 * The plugin under test is loaded from a snapshot copy, so the answer key that
 * lives next to the real plugin is not reachable from the session, and a run
 * that reaches a different copy of a skill is detected instead of trusted.
 */
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  closeSync,
  fstatSync,
  readSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { Arm, RunRecord, ToolUse } from "./types";
import { supervise, type SupervisedProcess } from "./supervise";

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

/** The largest text artifact, in bytes, that the runner will put in a report. */
const MAX_ARTIFACT_BYTES = 1_000_000;
/** The largest total text payload, in bytes, that one session may contribute. */
const MAX_TOTAL_ARTIFACT_BYTES = 5_000_000;

/**
 * Reject a path that would leave the directory the runner owns.
 *
 * The check uses real paths, so a symlink to a host file or a symlinked parent
 * cannot masquerade as content inside the sandbox. Nonregular files are also
 * rejected: reading a device or a pipe is not an artifact the assertions can
 * safely compare.
 */
export function assertSandboxPath(root: string, relativePath: string): string {
  if (relativePath === "" || isAbsolute(relativePath)) {
    throw new Error(`path ${relativePath} is outside the sandbox`);
  }
  const parts = relativePath.split(/[\\/]/);
  if (parts.some((part) => part === ".." || part === "." || part === "")) {
    throw new Error(`path ${relativePath} is outside the sandbox`);
  }
  const candidate = resolve(root, relativePath);
  if (!isInside(root, candidate)) {
    throw new Error(`path ${relativePath} is outside the sandbox`);
  }
  const stat = lstatSync(candidate, { throwIfNoEntry: false });
  if (stat === undefined) return candidate;
  if (stat.isDirectory()) return candidate;
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error(`path ${relativePath} is a nonregular file`);
  }
  if (stat.nlink > 1) {
    throw new Error(`path ${relativePath} has multiple hard links`);
  }
  const real = realpathSync(candidate);
  if (!isInside(realpathSync(root), real)) {
    throw new Error(`path ${relativePath} is outside the sandbox`);
  }
  return candidate;
}

/** Read a regular sandbox file only after its size is known to be bounded. */
function readBoundedText(root: string, relativePath: string): string {
  const path = assertSandboxPath(root, relativePath);
  const fd = openSync(path, "r");
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > MAX_ARTIFACT_BYTES) {
      throw new Error(`artifact ${relativePath} exceeds ${MAX_ARTIFACT_BYTES} bytes`);
    }
    const buffer = Buffer.alloc(info.size);
    let offset = 0;
    while (offset < info.size) {
      offset += readSync(fd, buffer, offset, info.size - offset);
    }
    return buffer.toString("utf8");
  } finally {
    closeSync(fd);
  }
}

/** Write the fixture into a fresh sandbox and apply the setup steps. */
export function createSandbox(fixture: Record<string, string>, setup: string[]): string {
  const sandbox = mkdtempSync(join(tmpdir(), `rill-eval-${scenarioSafe(fixture)}-`));
  for (const [path, content] of Object.entries(fixture)) {
    if (path.includes("\\") || isAbsolute(path) || path.split(/[\\/]/).includes("..")) {
      rmSync(sandbox, { recursive: true, force: true });
      throw new Error(`fixture path ${path} is outside the sandbox`);
    }
    const target = resolve(sandbox, path);
    if (!isInside(sandbox, target)) {
      rmSync(sandbox, { recursive: true, force: true });
      throw new Error(`fixture path ${path} is outside the sandbox`);
    }
    mkdirSync(resolve(target, ".."), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  try {
    for (const step of setup) {
      if (step === "git") {
        runSetup(sandbox, ["git", "init", "-q"]);
        runSetup(sandbox, ["git", "config", "user.email", "eval@rill.invalid"]);
        runSetup(sandbox, ["git", "config", "user.name", "Evaluation Fixture"]);
        runSetup(sandbox, ["git", "add", "-A"]);
        runSetup(sandbox, ["git", "commit", "-q", "-m", "fixture"]);
      }
    }
  } catch (error) {
    rmSync(sandbox, { recursive: true, force: true });
    throw error;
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
  let total = 0;
  for (const path of sandboxFiles(sandbox)) {
    if (!TEXT_EXTENSIONS.has(extensionOf(path))) continue;
    const content = readBoundedText(sandbox, path);
    total += Buffer.byteLength(content, "utf8");
    if (total > MAX_TOTAL_ARTIFACT_BYTES) {
      throw new Error(`session artifacts exceed ${MAX_TOTAL_ARTIFACT_BYTES} bytes`);
    }
    files[path] = content;
  }
  return files;
}

/** Every regular file in the sandbox, including binary and extension-less ones. */
export function sandboxFiles(sandbox: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(realpathSync(dir), { withFileTypes: true })) {
      if (entry.name === ".git") continue;
      const abs = join(dir, entry.name);
      const rel = relative(sandbox, abs);
      const checked = assertSandboxPath(sandbox, rel);
      if (entry.isDirectory()) {
        walk(checked);
        continue;
      }
      found.push(rel);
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
    if (rel.startsWith("..") || isAbsolute(rel)) continue;
    assertSandboxPath(sandbox, rel);
    touched.add(rel);
  }
  for (const path of sandboxFiles(sandbox)) {
    const current = readBoundedText(sandbox, path);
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
 * reported apart from a run that finished and got the answer wrong. The
 * supervisor's own reason covers the deadline and a process that never
 * started; the CLI's budget reason is checked first because a run the API cut
 * off reports an exit code, not a timeout.
 */
function resourceLimit(
  final: StreamEvent | undefined,
  stopReason: string | undefined,
): string | undefined {
  if (final?.terminal_reason === "budget_exhausted") return "budget exhausted";
  return stopReason;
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

/**
 * Prove a usable filesystem boundary with disposable canaries.
 *
 * A `--version` probe, or a probe that only expects failure, is not proof:
 * a bad bind also produces a nonzero exit with no stdout. This runs the same
 * namespace shape twice: once reading a guarded canary (which must fail) and
 * once reading a visible canary (which must succeed). Only that positive and
 * negative pair establishes that the namespace is active.
 */
export function hasBubblewrap(): boolean {
  const probe = mkdtempSync(join(tmpdir(), "rill-eval-bwrap-probe-"));
  const root = join(probe, "root");
  const secret = join(probe, "secret.txt");
  const visible = join(root, "visible.txt");
  const base = [
    "--ro-bind", "/", "/",
    "--tmpfs", "/tmp",
    "--tmpfs", probe,
    "--ro-bind", root, root,
    "--dev", "/dev",
    "--proc", "/proc",
    "--unshare-pid",
    "--die-with-parent",
  ];
  try {
    mkdirSync(root);
    writeFileSync(secret, "guarded-canary", "utf8");
    writeFileSync(visible, "visible-canary", "utf8");
    const guarded = spawnSync("bwrap", [...base, "cat", secret], {
      encoding: "utf8",
    });
    const visibleResult = spawnSync("bwrap", [...base, "cat", visible], {
      encoding: "utf8",
    });
    return (
      guarded.status !== 0 &&
      !guarded.stdout.includes("guarded-canary") &&
      visibleResult.status === 0 &&
      visibleResult.stdout.includes("visible-canary")
    );
  } catch {
    return false;
  } finally {
    rmSync(probe, { recursive: true, force: true });
  }
}

/**
 * The bubblewrap arguments that give a session its filesystem boundary.
 *
 * The host is mounted read-only, `/tmp` is emptied, and the host home is
 * masked. Only the session's own sandbox, home, and config are writable, plus
 * a read-only plugin snapshot and toolchain. The network remains available to
 * the CLI gateway; the session has no credentials from the host environment.
 */
export function sandboxArgs(paths: {
  sandbox: string;
  home: string;
  config: string;
  plugin?: string;
  toolchain: string;
  hostHome: string;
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
    paths.hostHome,
  ];
  if (existsSync(paths.toolchain)) {
    args.push("--ro-bind", paths.toolchain, paths.toolchain);
  }
  if (paths.plugin) {
    // The snapshot lives one level below a temporary parent; binding the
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

/**
 * Build the CLI invocation only when a real filesystem boundary exists.
 *
 * There is deliberately no unsandboxed fallback: an eval run without a
 * boundary is not evidence, so starting an agent in that state would only
 * create a report that has to be thrown away.
 */
export function isolatedInvocation(
  boundary: boolean,
  options: { timeoutMs?: number; maxBudgetUsd?: number } = {},
  paths: {
    sandbox: string;
    home: string;
    config: string;
    plugin?: string;
    toolchain: string;
    hostHome: string;
  } = { sandbox: "", home: "", config: "", toolchain: "", hostHome: "" },
): [string, string[]] {
  if (!boundary) throw new Error("a verified filesystem boundary is required before agent launch");
  const timeoutMs = options.timeoutMs ?? 600_000;
  const maxBudgetUsd = options.maxBudgetUsd ?? 5;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("timeout must be a finite positive number of milliseconds");
  }
  if (!Number.isFinite(maxBudgetUsd) || maxBudgetUsd <= 0) {
    throw new Error("maxBudgetUsd must be a finite positive number");
  }
  const argv = [
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
    "--setting-sources",
    "",
    "--strict-mcp-config",
    "--permission-mode",
    "acceptEdits",
    "--max-budget-usd",
    String(maxBudgetUsd),
  ];
  return [
    "bwrap",
    [...sandboxArgs({ ...paths, hostHome: paths.hostHome || hostHome() }), "claude", ...argv],
  ];
}

/** Run one isolated session and record what happened. */
export async function runSession(options: SessionOptions): Promise<SessionOutcome> {
  const boundary = hasBubblewrap();
  if (!boundary) {
    throw new Error("a verified filesystem boundary is required before agent launch");
  }
  const sandbox = createSandbox(options.fixture, options.setup);
  let home: string | undefined;
  let config: string | undefined;
  let plugin: string | undefined;
  const cleanup = () => {
    if (home !== undefined) rmSync(home, { recursive: true, force: true });
    if (config !== undefined) rmSync(config, { recursive: true, force: true });
    if (sandbox !== undefined) rmSync(sandbox, { recursive: true, force: true });
    if (plugin !== undefined) rmSync(dirname(plugin), { recursive: true, force: true });
  };
  try {
    home = mkdtempSync(join(tmpdir(), "rill-eval-home-"));
    config = mkdtempSync(join(tmpdir(), "rill-eval-config-"));
    plugin = options.arm === "without-skills" ? undefined : createPluginSnapshot();

    const [command, isolatedArgs] = isolatedInvocation(
      boundary,
      { timeoutMs: options.timeoutMs, maxBudgetUsd: options.maxBudgetUsd },
      {
        sandbox,
        home,
        config,
        plugin,
        toolchain: toolchainRoot(),
        hostHome: hostHome(),
      },
    );
    const argv = [
      ...isolatedArgs,
      "-p",
      options.prompt,
      "--model",
      options.model,
    ];
    if (plugin) argv.push("--plugin-dir", plugin);
    if (options.structured) argv.push("--json-schema", JSON.stringify(options.structured));

    const started = Date.now();
    const { stdout, stderr, code, stopReason } = await supervise(command, argv, {
      cwd: sandbox,
      env: isolatedEnv(home, config),
      timeoutMs: options.timeoutMs,
    });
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
        resourceLimited: resourceLimit(final, stopReason),
        sandboxed: boundary,
        armViolation: armViolation(options.arm, availableSkills, consulted, options.skill),
      };

    return { record };
  } finally {
    cleanup();
  }
}

type SpawnResult = SupervisedProcess;

/**
 * The environment a session runs in.
 *
 * Only explicitly named, non-secret variables cross the boundary. The
 * throwaway home hides host accounts, and the allowlist prevents host tokens,
 * proxies, and unrelated configuration from leaking into a report or a
 * session. Gateway credentials are not passed: the CLI authenticates outside
 * the eval process, and the agent has no reason to hold the host's identity.
 */
export function isolatedEnv(
  home: string,
  config: string,
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const allow = [
    "PATH",
    "LANG",
    "LC_ALL",
    "TERM",
    "NO_COLOR",
    "CLAUDE_CODE_ENTRYPOINT",
    "ANTHROPIC_BASE_URL",
    "MISE_DATA_DIR",
  ];
  const env: NodeJS.ProcessEnv = {
    HOME: home,
    CLAUDE_CONFIG_DIR: config,
    CLAUDE_CODE_ENTRYPOINT: "cli",
    GIT_TERMINAL_PROMPT: "0",
    GH_CONFIG_DIR: join(home, ".config", "gh"),
  };
  const unsafeBaseUrl = (value: string): boolean => {
    try {
      const parsed = new URL(value);
      return Boolean(parsed.username || parsed.password || parsed.search || parsed.hash);
    } catch {
      return true;
    }
  };
  for (const key of allow) {
    const value = source[key];
    if (value === undefined || key.toLowerCase().includes("token")) continue;
    if (key === "ANTHROPIC_BASE_URL") {
      if (unsafeBaseUrl(value)) continue;
      const parsed = new URL(value);
      parsed.pathname = parsed.pathname.replace(/\/+$/, "");
      env[key] = parsed.toString().replace(/\/$/, "");
      continue;
    }
    env[key] = value;
  }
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
