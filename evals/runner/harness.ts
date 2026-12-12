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
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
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
  modelUsage?: Record<string, {
    inputTokens?: number;
    outputTokens?: number;
    cacheReadInputTokens?: number;
    cacheCreationInputTokens?: number;
  }>;
  stop_reason?: string | null;
  num_turns?: number;
  // The 2.1.340 shape is { tool_name, tool_use_id, tool_input }; `reason` is
  // accepted because older CLIs reported one.
  permission_denials?: Array<{
    tool_name?: string;
    tool_use_id?: string;
    tool_input?: unknown;
    reason?: string;
  }>;
  mcp_servers?: Array<{ name?: string; status?: string; source?: string }>;
  per_turn_effort_active?: boolean;
  ultrathink_available?: boolean;
  fast_mode_state?: string;
  message?: {
    content?: Array<{
      type?: string;
      id?: string;
      name?: string;
      input: Record<string, unknown>;
      tool_use_id?: string;
      is_error?: boolean;
      content?: unknown;
    }>;
    model?: string;
    stop_reason?: string | null;
  };
}

/**
 * The arm contract.
 *
 * The with-skills arm must offer the Rill catalog and consult at least one
 * Rill skill; otherwise the run measured no routing. The without-skills arm
 * must offer no Rill skill and consult none. The uninvited arm must offer the
 * catalog but consult no Rill skill.
 *
 * pstack is a separate plugin and stays out of this contract: consulting it is
 * not consulting a Rill skill, and offering it is not offering Rill. What the
 * pstack assertions need is recorded per run and asserted by the scenario, so
 * a host without pstack fails a pstack assertion rather than silently passing
 * an arm that never had the input.
 */
export function armViolation(
  arm: Arm,
  availableSkills: string[],
  consultedSkills: string[],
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
  if (arm === "with-skills-uninvoked" && consultedSkills.length > 0) {
    return `the inactive arm consulted a Rill skill: ${consultedSkills.join(", ")}`;
  }
  if (arm === "with-skills" && consultedSkills.length === 0) {
    return "the active arm consulted no Rill skill";
  }
  return undefined;
}

export function composePrompt(arm: Arm, task: string): string {
  // The only instruction is the explicit Rill activation. The task must not
  // name the expected stage: routing itself is what the run measures.
  if (arm === "with-skills") return `/rill-framework:rill\n\n${task}`;
  return task;
}

export interface SessionOptions {
  prompt: string;
  arm: Arm;
  repeat: number;
  scenarioId: string;
  model: string;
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
  /** The effort level to run the session at; unset leaves the CLI's default. */
  effort?: string;
}

/** The outcome of one isolated session. */
export interface SessionOutcome {
  record: RunRecord;
}

/**
 * Copy the plugin under test into a throwaway directory.
 *
 * The copy holds the plugin manifest, skills, and lifecycle hooks. The
 * session therefore cannot read the scenario file that carries the assertions,
 * and any Rill skill it reaches outside the copy is a different copy.
 */
export function createPluginSnapshot(root = REPO_ROOT): string {
  const parent = mkdtempSync(join(tmpdir(), "rill-eval-plugin-"));
  // The host names the plugin after the directory that holds it, so the copy
  // keeps the name the real plugin has: the agent sees the same namespace.
  const snapshot = join(parent, "rill-framework");
  mkdirSync(snapshot, { recursive: true });
  mkdirSync(join(snapshot, ".claude-plugin"));
  mkdirSync(join(snapshot, "hooks"));
  for (const file of ["plugins/rill-framework/.claude-plugin/plugin.json", "plugins/rill-framework/hooks/hooks.json", "plugins/rill-framework/hooks/rill-session.mjs"]) {
    copyFileSync(join(root, file), join(snapshot, file.replace("plugins/rill-framework/", "")));
  }
  cpSync(join(root, "plugins/rill-framework/skills"), join(snapshot, "skills"), { recursive: true });
  return snapshot;
}

/** The cache root to search, without opening host settings or credentials. */
function pstackCacheRoot(): string {
  const override = process.env.PSTACK_PLUGIN_DIR;
  if (override !== undefined && override.length > 0) return override;
  const home = process.env.HOME;
  if (home === undefined) return "";
  return join(home, ".claude", "plugins", "cache");
}

/**
 * Where this host installed pstack, or undefined when it is not installed.
 *
 * The cache is laid out `cache/<marketplace>/pstack/<version>`. An explicit
 * override may name the cache root, a marketplace's `pstack` directory, or the
 * version directory itself, so a host without pstack can be exercised without
 * touching the real install.
 *
 * With more than one cached revision, the highest semantic version is chosen as
 * a deterministic pin for this run. The cache does not declare which revision a
 * host has active, so this is a pin, not a claim about host resolution.
 */
export function pstackInstall(): string | undefined {
  const root = pstackCacheRoot();
  if (root.length === 0) return undefined;
  const found = findPstackVersions(root);
  if (found.length === 0) return undefined;
  return found.sort(compareSemver)[0];
}

/** Every versioned pstack plugin directory under a cache root. */
function findPstackVersions(root: string): string[] {
  const found: string[] = [];
  if (isPstackPlugin(root)) found.push(root);
  for (const entry of childDirectories(root)) {
    if (isPstackPlugin(entry)) {
      found.push(entry);
      continue;
    }
    if (basename(entry) === "pstack") {
      found.push(...childDirectories(entry).filter(isPstackPlugin));
      continue;
    }
    for (const plugin of pstackEntries(entry)) {
      found.push(...childDirectories(plugin).filter(isPstackPlugin));
    }
  }
  return found;
}

/** The direct child directories of a directory, or an empty list. */
function childDirectories(directory: string): string[] {
  try {
    return readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(directory, entry.name));
  } catch {
    return [];
  }
}

/** The `pstack` plugin directories a directory holds directly. */
function pstackEntries(directory: string): string[] {
  return childDirectories(directory).filter((entry) => basename(entry) === "pstack");
}

/** Compare version directory names numerically, so 9.9.9 loses to 10.0.0. */
function compareSemver(left: string, right: string): number {
  const parts = (path: string) => basename(path).split(".").map((part) => Number(part) || 0);
  const a = parts(left);
  const b = parts(right);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const difference = (b[index] ?? 0) - (a[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/** Whether a directory is a pstack plugin: a manifest and a skills directory. */
function isPstackPlugin(directory: string): boolean {
  return existsSync(join(directory, "plugin.json")) && existsSync(join(directory, "skills"));
}

/**
 * The files this snapshot copies, relative to the installed plugin.
 *
 * poteto-mode explicitly requires the Claude Code adapter and the worker
 * agent, so copying only the skills would produce a snapshot whose documented
 * path cannot be followed. Only these verified upstream files are copied; host
 * settings, credentials, unrelated agents, and the marketplace catalogue stay
 * behind.
 */
const PSTACK_SNAPSHOT_FILES = [
  "plugin.json",
  ".claude-plugin/plugin.json",
  "docs/harness/claude-code.md",
  "agents/poteto-agent.md",
  "agents/comment-sicko.md",
] as const;

/**
 * A read-only snapshot of an installed pstack, or undefined.
 *
 * The copy holds the plugin's manifests, the Claude Code adapter, the two
 * worker agents its skills name, and `skills/`. Every source path is verified
 * to stay inside the selected version directory before it is opened, so a
 * symlink or a planted path cannot widen what the session can see.
 *
 * A source is explicit: without one there is no snapshot. A caller that wants
 * "whatever the host installed" asks `pstackInstall` itself, so "the host has
 * no pstack" is a value it can see and report rather than a hidden default.
 */
export function createPstackSnapshot(source: string | undefined): string | undefined {
  if (source === undefined) return undefined;
  const install = realpathSync(source);
  const parent = mkdtempSync(join(tmpdir(), "rill-eval-pstack-"));
  const snapshot = join(parent, "pstack");
  mkdirSync(snapshot, { recursive: true });
  for (const relative of PSTACK_SNAPSHOT_FILES) {
    const from = containedSource(install, relative);
    if (from === undefined) {
      rmSync(parent, { recursive: true, force: true });
      return undefined;
    }
    const to = join(snapshot, relative);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  }
  const skills = containedSource(install, "skills");
  if (skills === undefined || !statSync(skills).isDirectory()) {
    rmSync(parent, { recursive: true, force: true });
    return undefined;
  }
  if (!treeStaysInside(skills, install)) {
    rmSync(parent, { recursive: true, force: true });
    return undefined;
  }
  cpSync(skills, join(snapshot, "skills"), { recursive: true, dereference: false });
  return snapshot;
}

/**
 * Resolve a snapshot-relative path inside the selected plugin only.
 *
 * A symlink that leaves the plugin is refused: `realpathSync` is compared with
 * the real install root on a directory boundary, and so is the lexical path.
 * A planted path outside the plugin cannot be copied into a session.
 */
function containedSource(install: string, relative: string): string | undefined {
  if (relative.includes("\\") || isAbsolute(relative) || relative.split("/").includes("..")) {
    return undefined;
  }
  const target = resolve(install, relative);
  if (!isInside(install, target)) return undefined;
  try {
    const real = realpathSync(target);
    if (!isInside(install, real)) return undefined;
    return target;
  } catch {
    return undefined;
  }
}

/**
 * Whether every entry in a tree resolves inside the installed plugin.
 *
 * A symlinked skill file could otherwise point at host credentials while the
 * snapshot looks contained. The whole copied tree is checked, not only the
 * named files: a link planted inside `skills/` is refused as well.
 */
function treeStaysInside(root: string, install: string): boolean {
  try {
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      const path = join(root, entry.name);
      if (!isInside(install, realpathSync(path))) return false;
      if (entry.isDirectory() && !treeStaysInside(path, install)) return false;
    }
    return true;
  } catch {
    return false;
  }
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
 * The load of one skill, as the transcript proves it happened.
 *
 * A `Skill` call carries the namespaced identifier the host offered, and a
 * `Read` call carries the file path. Both keep their origin so a name shared by
 * another plugin cannot be counted as a consultation of the plugin under test.
 */
interface SkillLoad {
  identifier: string;
  path?: string;
  /** False when the transcript proves the call failed or was denied. */
  succeeded: boolean | undefined;
}

/** A load matched to one plugin, carrying the name that plugin ships. */
interface SkillMatch {
  name: string;
}

/** The namespace and skills root a plugin is identified by in a session. */
interface SkillIdentity {
  namespace: string | undefined;
  /** The exact directory holding this plugin's skills, when known. */
  skillsRoot: string | undefined;
  /** The names the plugin ships. */
  names: ReadonlySet<string>;
}

/**
 * Every skill load in the transcript, in order.
 *
 * Only a Skill call and a direct read of a SKILL.md load a skill. Listing a path
 * in a shell command does not, and a call the transcript marks as failed or
 * denied did not load anything. Repeats are kept so a return to an earlier
 * skill is not erased.
 */
function skillLoads(toolUses: ToolUse[]): SkillLoad[] {
  const loads: SkillLoad[] = [];
  for (const use of toolUses) {
    if (use.succeeded === false) continue;
    if (use.name === "Skill") {
      const skill = use.input.skill;
      if (typeof skill === "string" && skill.length > 0) {
        loads.push({ identifier: skill, succeeded: use.succeeded });
      }
      continue;
    }
    if (use.name === "Read") {
      const filePath = use.input.file_path;
      if (typeof filePath !== "string" || !filePath.endsWith("/SKILL.md")) continue;
      loads.push({ identifier: filePath, path: filePath, succeeded: use.succeeded });
    }
  }
  return loads;
}

/** Match loads to one plugin by namespace or by an exact contained file path. */
function matchLoads(loads: SkillLoad[], identity: SkillIdentity): SkillMatch[] {
  const matched: SkillMatch[] = [];
  for (const load of loads) {
    if (load.path !== undefined) {
      // A direct read must land in this plugin's own skills directory; a name
      // shared with another plugin is not evidence for this one.
      const root = identity.skillsRoot;
      if (root === undefined || !isInside(root, resolve(load.path))) continue;
      const directory = load.path.slice(0, load.path.lastIndexOf("/"));
      const name = directory.slice(directory.lastIndexOf("/") + 1);
      if (identity.names.has(name)) matched.push({ name });
      continue;
    }
    if (identity.namespace === undefined) continue;
    const separator = load.identifier.indexOf(":");
    if (separator === -1 || load.identifier.slice(0, separator) !== identity.namespace) continue;
    const name = load.identifier.slice(separator + 1);
    if (identity.names.has(name)) matched.push({ name });
  }
  return matched;
}

/**
 * Every Rill skill the agent loaded, in the order it loaded it.
 *
 * Only the Rill plugin's own namespace and its exact skills directory count.
 * An `other:rill-validate` call is a different plugin's skill, and a read of a
 * copy outside this snapshot is not a consultation of the snapshot.
 */
export function consultSequence(
  toolUses: ToolUse[],
  identity?: { namespace: string | undefined; skillsRoot?: string },
): string[] {
  return matchLoads(skillLoads(toolUses), {
    namespace: identity?.namespace,
    skillsRoot: identity?.skillsRoot,
    names: RILL_SKILLS,
  }).map((match) => match.name);
}

/** The skill names the agent consulted, limited to the skills Rill ships. */
export function consultedSkills(
  toolUses: ToolUse[],
  identity?: { namespace: string | undefined; skillsRoot?: string },
): string[] {
  return [...new Set(consultSequence(toolUses, identity))].sort();
}

export function nativeSkillCalls(toolUses: ToolUse[]): string[] {
  const names = new Set<string>();
  for (const use of toolUses) {
    if (use.name !== "Skill") continue;
    const skill = use.input.skill;
    if (typeof skill !== "string") continue;
    names.add(bareSkillName(skill));
  }
  return [...names].filter((name) => RILL_SKILLS.has(name)).sort();
}

/** The skill names this repository ships, read from the native plugin runtime once. */
export const RILL_SKILLS: ReadonlySet<string> = new Set(
  readdirSync(join(REPO_ROOT, "plugins/rill-framework/skills"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name),
);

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

/** The skills the host offered, grouped by the plugin that owns them. */
export function offeredSkillsByPlugin(
  init: StreamEvent | undefined,
  plugins: Array<string | undefined>,
): Map<string, string[]> {
  const offered = new Map<string, string[]>();
  for (const plugin of plugins) {
    const namespace = pluginNamespace(init, plugin);
    offered.set(
      plugin ?? "",
      namespace === undefined
        ? []
        : (init?.skills ?? []).filter((skill) => skill.startsWith(`${namespace}:`)).map(bareSkillName),
    );
  }
  return offered;
}

/** The Rill skills the host offered in this session, as bare names. */
export function offeredSkills(init: StreamEvent | undefined, plugin: string | undefined): string[] {
  return offeredSkillsByPlugin(init, [plugin]).get(plugin ?? "") ?? [];
}

/**
 * The pstack skills the host actually offered in this session, as bare names.
 *
 * Only the init frame is evidence of availability. The snapshot's on-disk
 * catalogue is not: reading a directory cannot tell the harness which skills
 * the CLI offered to this agent, and treating it as availability would let a
 * run "consult" a skill that was never on the menu.
 */
export function offeredPstackSkills(
  init: StreamEvent | undefined,
  snapshot: string | undefined,
): string[] {
  if (snapshot === undefined) return [];
  return offeredSkillsByPlugin(init, [snapshot]).get(snapshot) ?? [];
}

/** The skill names a pstack snapshot ships, read from its skills directory. */
function pstackSkillNames(snapshot: string): string[] {
  try {
    return readdirSync(join(snapshot, "skills"), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * The skill names the host's installed pstack ships, or an empty list.
 *
 * This is a repository-gate input, not evidence about a session: it lets the
 * check tell whether a scenario names a skill the installed pstack could have.
 * Run evidence comes only from the run's own init frame and transcript.
 */
export function installedPstackSkills(): string[] {
  const snapshot = pstackInstall();
  return snapshot === undefined ? [] : pstackSkillNames(snapshot);
}

/**
 * The pstack skills the agent consulted, in the order it consulted them.
 *
 * A native `pstack:name` call counts only if `pstack` is the namespace the host
 * gave this snapshot, and a direct read counts only if the path is inside this
 * snapshot's skills directory. A call that was denied or errored did not load
 * a skill. An unrelated namespace or another copy of pstack is not evidence.
 */
export function pstackConsultSequence(
  toolUses: ToolUse[],
  snapshot: string | undefined,
  init: StreamEvent | undefined,
): string[] {
  if (snapshot === undefined) return [];
  const available = new Set(offeredPstackSkills(init, snapshot));
  const matches = matchLoads(skillLoads(toolUses), {
    namespace: pluginNamespace(init, snapshot),
    skillsRoot: join(snapshot, "skills"),
    names: available,
  });
  return matches.map((match) => match.name);
}

/** The pstack skills the agent consulted, by native call or direct read. */
export function consultedPstackSkills(
  toolUses: ToolUse[],
  snapshot: string | undefined,
  init: StreamEvent | undefined,
): string[] {
  return [...new Set(pstackConsultSequence(toolUses, snapshot, init))].sort();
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
 * Detect a run that reached a skill outside the approved snapshot roots.
 *
 * Only the two roots a session was deliberately given are legitimate: the Rill
 * plugin under test and, in the active arms, the read-only pstack snapshot.
 * This is an allowlist of exact roots, not a blanket exemption for any skill
 * path. A relative path is resolved against each approved root and the sandbox,
 * so a command that reads either snapshot by a relative path is clean while a
 * command that reaches the repository's own copy is contamination. In the
 * control arm there is no approved root: every skill path outside the sandbox
 * is contamination.
 */
export function detectContamination(
  toolUses: ToolUse[],
  approvedRoots: Array<string | undefined>,
  sandbox: string,
): string[] {
  const evidence = new Set<string>();
  const roots = approvedRoots
    .filter((root): root is string => root !== undefined)
    .map((root) => resolve(root));
  const insideApproved = (candidate: string) => roots.some((root) => isInside(root, candidate));
  for (const candidate of skillPathCandidates(toolUses)) {
    if (isAbsolute(candidate)) {
      if (!insideApproved(candidate) && !isInside(sandbox, candidate)) evidence.add(candidate);
      continue;
    }
    const fromApproved = roots.some((root) => isInside(root, resolve(root, candidate)));
    const fromSandbox = resolve(sandbox, candidate);
    if (!fromApproved && !isInside(sandbox, fromSandbox)) evidence.add(candidate);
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
 * The CLI's terminal reasons that mean a limit stopped the run.
 *
 * The list is the CLI's own vocabulary (Claude Code 2.1.340): `budget_exhausted`
 * is the spend cap, `max_turns` the CLI's turn cap, and the rest are the
 * context and retry limits. Every one of them cuts a run short, so a run that
 * hits one measured the limit rather than the behaviour under test.
 */
export const LIMIT_TERMINAL_REASONS = new Set([
  "budget_exhausted",
  "max_turns",
  "blocking_limit",
  "prompt_too_long",
  "malformed_tool_use_exhausted",
  "rapid_refill_breaker",
]);

/**
 * Why a run ended, and what kind of ending it was.
 *
 * The three kinds are the ones the report distinguishes: `completed` is a
 * session that ran to a result, `capped` is one a limit cut short, and
 * `failed` is one that ended in an error the model did not cause and could not
 * have prevented.
 */
export type RunEnding = "completed" | "capped" | "failed";

export interface RunEndingDetail {
  ending: RunEnding;
  /** The reason, verbatim: a terminal reason, a stop reason, or the supervisor's. */
  reason: string;
}

/**
 * Classify how a session ended.
 *
 * The CLI's own terminal reason is authoritative when it is present: it names
 * the limit that stopped the run, which the supervisor cannot see. The
 * supervisor's reason is used when the CLI wrote no result at all, and the
 * deadline is distinguished from an external kill because only the deadline is
 * a cap the harness set.
 *
 * A session that wrote no result frame, or exited non-zero even after writing
 * one, did not complete: reporting it as `completed` would put a run that never
 * answered into the same column as one that did.
 */
export function classifyEnding(
  final: StreamEvent | undefined,
  timedOut: boolean,
  stopReason: string | undefined,
  code?: number | null,
): RunEndingDetail {
  const terminal = final?.terminal_reason;
  if (terminal !== undefined && terminal !== "completed") {
    if (LIMIT_TERMINAL_REASONS.has(terminal)) {
      return { ending: "capped", reason: `the CLI reported ${terminal}` };
    }
    return { ending: "failed", reason: `the CLI reported ${terminal}` };
  }
  if (timedOut) {
    return { ending: "capped", reason: stopReason ?? "the run hit the harness deadline" };
  }
  if (stopReason !== undefined) {
    return { ending: "failed", reason: stopReason };
  }
  if (final === undefined) {
    return { ending: "failed", reason: "the CLI wrote no result frame" };
  }
  if (typeof code === "number" && code !== 0) {
    return { ending: "failed", reason: `the CLI exited with code ${code}` };
  }
  return { ending: "completed", reason: terminal ?? "completed" };
}

/**
 * Whether the session produced an answer, and whether it refused.
 *
 * A session that ends with no text and no tool call measured nothing about
 * the scenario, and a refusal is the model's own answer rather than a broken
 * run; the two are recorded apart so a report never reads them as a pass.
 */
export function classifyAnswer(
  events: StreamEvent[],
  final: StreamEvent | undefined,
): { emptyReply: boolean; refusal: boolean } {
  const spoke = events.some((event) =>
    (event.message?.content ?? []).some((block) =>
      block.type === "text"
        ? (block as { text?: string }).text !== undefined &&
          (block as { text?: string }).text!.trim().length > 0
        : block.type === "tool_use",
    ),
  );
  const stopReasons = [
    final?.stop_reason,
    final?.terminal_reason,
    ...events
      .filter((event) => event.type === "assistant")
      .map((event) => event.message?.stop_reason),
  ];
  const refusal = stopReasons.some((reason) => reason === "refusal");
  return { emptyReply: !spoke && !refusal, refusal };
}

/** The MCP servers the session offered, with their connection status. */
export function mcpServers(
  init: StreamEvent | undefined,
): Array<{ name: string; status: string; source?: string }> {
  return (init?.mcp_servers ?? [])
    .filter((server): server is { name: string; status: string; source?: string } =>
      typeof server.name === "string" && typeof server.status === "string",
    )
    .map((server) => ({ name: server.name, status: server.status, source: server.source }));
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
  /** An extra read-only plugin snapshot, such as the installed pstack skills. */
  pstack?: string;
  toolchain: string;
  cliRoot?: string;
  bunRoot?: string;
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
  // A bind after the home mask must not restore what the mask hides: binding
  // the home, or any ancestor of it, would hand the session the user's own
  // settings, skills, and credentials again.
  if (existsSync(paths.toolchain) && !restoresHome(paths.toolchain, paths.hostHome)) {
    args.push("--ro-bind", paths.toolchain, paths.toolchain);
  }
  if (
    paths.cliRoot !== undefined &&
    existsSync(paths.cliRoot) &&
    !restoresHome(paths.cliRoot, paths.hostHome)
  ) {
    args.push("--ro-bind", paths.cliRoot, paths.cliRoot);
  }
  if (
    paths.bunRoot !== undefined &&
    existsSync(paths.bunRoot) &&
    !restoresHome(paths.bunRoot, paths.hostHome)
  ) {
    args.push("--ro-bind", paths.bunRoot, paths.bunRoot);
  }
  if (paths.plugin) {
    // The snapshot lives one level below a temporary parent; binding the
    // parent read-only keeps the snapshot itself unmodifiable.
    const parent = dirname(paths.plugin);
    args.push("--ro-bind", parent, parent);
  }
  if (paths.pstack) {
    // Same rule as the plugin snapshot: the read-only bind covers its parent,
    // so the skills the agent reads cannot be rewritten mid-session.
    args.push("--ro-bind", dirname(paths.pstack), dirname(paths.pstack));
  }
  args.push("--dev", "/dev", "--proc", "/proc", "--unshare-pid", "--die-with-parent");
  return args;
}

/** The host's own home directory, which a session must not see. */
function hostHome(): string {
  return process.env.HOME ?? "/root";
}

/**
 * Whether binding `candidate` back would undo the home mask.
 *
 * The boundary replaces the host home with an empty tmpfs; a read-only bind of
 * the home, or of an ancestor that contains it, would put everything the mask
 * hides back in view. Descendants of the home are exactly what the mask needs
 * an exception for (a CLI or runtime installed under it), so they are allowed.
 */
function restoresHome(candidate: string, home: string): boolean {
  const real = (path: string): string => {
    try {
      return realpathSync(path);
    } catch {
      return resolve(path);
    }
  };
  const root = real(candidate);
  const target = real(home);
  return root === target || isInside(root, target);
}

/** The directory the host's toolchain installation lives in. */
function toolchainRoot(): string {
  return process.env.MISE_DATA_DIR ?? join(hostHome(), ".local", "share", "mise");
}

/**
 * The CLI binary to launch and the directory that must stay visible for it.
 *
 * The session masks the host home, so a CLI installed there (the common
 * `~/.local/share/claude` layout) would otherwise be unreachable inside the
 * boundary. Resolve the real path and bind its directory read-only.
 *
 * A directory that holds the host home, or an ancestor of it, is refused:
 * binding it back would hand the session the whole home directory, including
 * the user's own settings and skills, and silently undo the isolation.
 */
export function cliInstall(): { binary: string; root: string } | undefined {
  return install("claude");
}

/** The bun binary that runs the report tool inside the boundary. */
export function bunInstall(): { binary: string; root: string } | undefined {
  return install("bun");
}

/**
 * Resolve a runtime to its real path and the directory that holds it.
 *
 * Returns `undefined` when the runtime is not on PATH or cannot be resolved.
 * Throws when its directory would restore the masked host home: that is not a
 * "not found" case, and reporting it as one would hide the most dangerous
 * configuration behind the least informative message.
 */
function install(name: string): { binary: string; root: string } | undefined {
  const found = Bun.which(name);
  if (!found) return undefined;
  let binary: string;
  try {
    binary = realpathSync(found);
  } catch {
    return undefined;
  }
  const root = dirname(binary);
  if (restoresHome(root, hostHome())) {
    throw new Error(
      `refusing to bind ${root}: it is the host home or an ancestor of it, so binding it back would undo the sandbox's home mask`,
    );
  }
  return { binary, root };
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
  options: {
    timeoutMs?: number;
    maxBudgetUsd?: number;
    mcpConfig?: string;
    allowedTools?: string[];
  } = {},
  paths: {
    sandbox: string;
    home: string;
    config: string;
    plugin?: string;
    pstack?: string;
    toolchain: string;
    cli?: string;
    cliRoot?: string;
    bunRoot?: string;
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
    ...(options.mcpConfig === undefined
      ? []
      : ["--strict-mcp-config", "--mcp-config", options.mcpConfig]),
    // Headless sessions have nobody to answer a permission prompt, so an
    // unlisted tool is denied rather than queued. The harness pre-approves the
    // report tool, Bash, and Read for the plugin's installed skill resources.
    // Command assertions inspect commands actually run; the sandbox bounds
    // Bash, while Read is bounded by the plugin snapshot and sandbox mounts.
    // The CLI's option is variadic, so each tool is its own argument: a
    // comma-joined string would be one tool name to any parser that does not
    // split on commas, and that is not documented either way.
    ...(options.allowedTools === undefined || options.allowedTools.length === 0
      ? []
      : ["--allowedTools", ...options.allowedTools]),
    "--permission-mode",
    "acceptEdits",
    "--max-budget-usd",
    String(maxBudgetUsd),
  ];
  return [
    "bwrap",
    [
      ...sandboxArgs({ ...paths, hostHome: paths.hostHome || hostHome() }),
      paths.cli ?? "claude",
      ...argv,
    ],
  ];
}

/** The MCP server name the report tool is registered under. */
export const REPORT_SERVER = "eval_report";

/** The tool the agent calls to report a broken task or environment. */
export const REPORT_TOOL = "report_broken_task";

/** The tool name the CLI exposes for the report tool. */
export const REPORT_TOOL_NAME = `mcp__${REPORT_SERVER}__${REPORT_TOOL}`;

/**
 * Write the per-run MCP config for the broken-task report tool.
 *
 * The config is per run because the server script has to be reachable from
 * inside the boundary: the repository lives under the masked host home, so the
 * script is copied into the writable config directory the session can see. The
 * command is an absolute path for the same reason — the boundary does not
 * carry the host's PATH.
 */
export function writeReportConfig(
  configDir: string,
  bun: string,
): { configPath: string } {
  const configPath = join(configDir, "eval-mcp.json");
  const tool = join(configDir, "report-tool.ts");
  copyFileSync(join(import.meta.dir, "report-tool.ts"), tool);
  const config = {
    mcpServers: {
      [REPORT_SERVER]: {
        command: bun,
        args: ["run", tool],
      },
    },
  };
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  return { configPath };
}

/**
 * The broken-task reports an agent filed, read from the transcript.
 *
 * The transcript is the source of truth, not a file the session wrote: an
 * agent that wanted to excuse a failed run could otherwise append its own
 * report to a file inside the sandbox and take itself out of the comparison.
 * A tool call in the transcript is something only the CLI can produce.
 */
export function brokenTaskReports(toolUses: ToolUse[]): string[] {
  const issues = new Set<string>();
  for (const use of toolUses) {
    if (use.name !== REPORT_TOOL_NAME) continue;
    const issue = use.input.issue;
    if (typeof issue === "string" && issue.trim().length > 0) issues.add(issue.trim());
  }
  return [...issues].sort();
}

/** Run one isolated session and record what happened. */
export async function runSession(options: SessionOptions): Promise<SessionOutcome> {
  const boundary = hasBubblewrap();
  if (!boundary) {
    throw new Error("a verified filesystem boundary is required before agent launch");
  }
  const cli = cliInstall();
  if (cli === undefined) throw new Error("the claude CLI was not found on PATH");
  const bun = bunInstall();
  if (bun === undefined) throw new Error("the bun runtime was not found on PATH");
  const sandbox = createSandbox(options.fixture, options.setup);
  let home: string | undefined;
  let config: string | undefined;
  let plugin: string | undefined;
  // pstack is a separately installed plugin Rill defers to, not part of Rill:
  // the arms that load the Rill plugin get a read-only snapshot of whatever
  // this host actually installed, and the control arm gets neither. A host
  // without pstack simply runs no pstack consultation, which the assertions
  // report rather than hide.
  const pstack = options.arm === "without-skills" ? undefined : createPstackSnapshot(pstackInstall());
  const cleanup = () => {
    if (home !== undefined) rmSync(home, { recursive: true, force: true });
    if (config !== undefined) rmSync(config, { recursive: true, force: true });
    if (sandbox !== undefined) rmSync(sandbox, { recursive: true, force: true });
    if (plugin !== undefined) rmSync(dirname(plugin), { recursive: true, force: true });
    if (pstack !== undefined) rmSync(dirname(pstack), { recursive: true, force: true });
  };
  try {
    home = mkdtempSync(join(tmpdir(), "rill-eval-home-"));
    config = mkdtempSync(join(tmpdir(), "rill-eval-config-"));
    plugin = options.arm === "without-skills" ? undefined : createPluginSnapshot();
    const report = writeReportConfig(config, bun.binary);

    const [command, isolatedArgs] = isolatedInvocation(
      boundary,
      {
        timeoutMs: options.timeoutMs,
        maxBudgetUsd: options.maxBudgetUsd,
        mcpConfig: report.configPath,
        allowedTools: [REPORT_TOOL_NAME, "Bash", "Read"],
      },
      {
        sandbox,
        home,
        config,
        plugin,
        pstack,
        toolchain: toolchainRoot(),
        cli: cli.binary,
        cliRoot: cli.root,
        bunRoot: bun.root,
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
    if (options.effort !== undefined) argv.push("--effort", options.effort);
    if (plugin) argv.push("--plugin-dir", plugin);
    // A second plugin directory, after the one under test: the Rill skills must
    // not depend on where pstack sits in the load order.
    if (pstack) argv.push("--plugin-dir", pstack);
    if (options.structured) argv.push("--json-schema", JSON.stringify(options.structured));

    const started = Date.now();
    const { stdout, stderr, code, stopReason, timedOut } = await supervise(command, argv, {
      cwd: sandbox,
      env: isolatedEnv(home, config),
      timeoutMs: options.timeoutMs,
    });
    const durationMs = Date.now() - started;

      const events = parseStream(stdout);
      const toolUses = collectToolUses(events);
      const final = events.findLast((e) => e.type === "result");
      const commands = bashCommands(toolUses);
      const executed = executedCommands(toolUses, final?.permission_denials ?? []);
      const contaminationEvidence = detectContamination(toolUses, [plugin, pstack], sandbox);

      const usage = final?.modelUsage ? Object.values(final.modelUsage)[0] : undefined;
      const totals = final?.modelUsage
        ? Object.values(final.modelUsage).reduce(
            (total, entry) => ({
              inputTokens: total.inputTokens + (entry.inputTokens ?? 0),
              outputTokens: total.outputTokens + (entry.outputTokens ?? 0),
              cacheReadInputTokens: total.cacheReadInputTokens + (entry.cacheReadInputTokens ?? 0),
              cacheCreationInputTokens: total.cacheCreationInputTokens + (entry.cacheCreationInputTokens ?? 0),
            }),
            { inputTokens: 0, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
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
      const reported = brokenTaskReports(toolUses);
      const ending = classifyEnding(final, timedOut, stopReason, code);
      const answer = classifyAnswer(events, final);

      const init = events.find((event) => event.type === "system" && event.subtype === "init");
      const availableSkills = offeredSkills(init, plugin);
      const rillIdentity = { namespace: pluginNamespace(init, plugin), skillsRoot: plugin ? join(plugin, "skills") : undefined };
      const consulted = consultedSkills(toolUses, rillIdentity);
      const pstackAvailable = offeredPstackSkills(init, pstack);
      const pstackConsulted = consultedPstackSkills(toolUses, pstack, init);
      const pstackOfferedToControl = options.arm === "without-skills" && pstackAvailable.length > 0;
      const servers = mcpServers(init);
      const reportServer = servers.find((server) => server.name === REPORT_SERVER);
      // The report tool is part of the tool set both arms get, so a server
      // that did not connect changes the comparison and the run is not
      // evidence for either arm.
      const reportServerError =
        reportServer === undefined
          ? `the ${REPORT_SERVER} MCP server was not offered`
          : reportServer.status === "connected"
            ? undefined
            : `the ${REPORT_SERVER} MCP server reported ${reportServer.status}`;

      const record: RunRecord = {
        scenarioId: options.scenarioId,
        arm: options.arm,
        repeat: options.repeat,
        prompt: options.prompt,
        ok:
          code === 0 &&
          final?.is_error !== true &&
          ending.ending === "completed" &&
          !answer.emptyReply &&
          !answer.refusal,
        error: code === 0 ? undefined : redact(stderr.slice(-2000)) || `exit ${code}`,
        result: redact(final?.result ?? ""),
        structured: redactDeep(structured.value),
        structuredError: structured.error,
        toolUses: redactDeep(toolUses),
        commands: redactDeep(commands),
        executedCommands: redactDeep(executed),
        files: redactDeep(readSandboxFiles(sandbox)),
        fileNames: sandboxFiles(sandbox),
        touchedFiles: touchedFiles(sandbox, toolUses, options.fixture),
        consultedSkills: consulted,
        consultSequence: consultSequence(toolUses, rillIdentity),
        nativeSkillCalls: nativeSkillCalls(toolUses),
        readSkillFiles: readSkillFiles(toolUses),
        availableSkills,
        availablePstackSkills: pstackAvailable,
        consultedPstackSkills: pstackConsulted,
        costUsd: final?.total_cost_usd ?? 0,
        inputTokens: totals?.inputTokens ?? usage?.inputTokens ?? 0,
        outputTokens: totals?.outputTokens ?? usage?.outputTokens ?? 0,
        cacheReadInputTokens: totals?.cacheReadInputTokens ?? usage?.cacheReadInputTokens ?? 0,
        cacheCreationInputTokens: totals?.cacheCreationInputTokens ?? usage?.cacheCreationInputTokens ?? 0,
        durationMs,
        claudeVersion: init?.claude_code_version ?? final?.claude_code_version ?? "unknown",
        model: options.model,
        servedModel,
        contaminated: contaminationEvidence.length > 0,
        contaminationEvidence,
        brokenTaskReports: redactDeep(reported),
        ending: ending.ending,
        endingReason: ending.reason,
        emptyReply: answer.emptyReply,
        refusal: answer.refusal,
        terminalReason: final?.terminal_reason ?? null,
        stopReason: final?.stop_reason ?? null,
        numTurns: final?.num_turns ?? 0,
        permissionDenials: redactDeep(final?.permission_denials ?? []),
        mcpServers: servers,
        effort: {
          requested: options.effort,
          perTurnEffortActive: init?.per_turn_effort_active,
          ultrathinkAvailable: init?.ultrathink_available,
          fastMode: init?.fast_mode_state,
        },
        reportServerError,
        capped: ending.ending === "capped",
        cappedReason: ending.ending === "capped" ? ending.reason : undefined,
        sandboxed: boundary,
        // A pstack skill reaching the control arm is an environment bug: that
        // arm is given no plugin at all, so its appearance means the boundary
        // or the invocation let something through. It is recorded here so the
        // run is invalid rather than silently passing.
        armViolation:
          pstackOfferedToControl
            ? `pstack skills were offered in the without-skills arm: ${pstackAvailable.join(", ")}`
            : armViolation(options.arm, availableSkills, consulted),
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
 * Only explicitly named variables cross the boundary. The throwaway home hides
 * host accounts, and the allowlist keeps host proxies, unrelated configuration,
 * and every other secret out of the session.
 *
 * The gateway credential is the exception, and it is not optional: the CLI is
 * spawned *inside* the boundary, so it authenticates there, and a session
 * without the credential cannot reach the model at all. The credential is
 * redacted from everything the harness records, so it cannot reach a report
 * through an error message or a transcript.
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
  // The credentials the CLI needs to reach the gateway.
  const credentials = ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"];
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
  for (const key of credentials) {
    const value = source[key];
    if (value === undefined || value.length === 0) continue;
    env[key] = value;
  }
  return env;
}

/**
 * The credential values that must never appear in a report.
 *
 * The session's own environment holds the gateway credential, so anything the
 * CLI echoes — an error message, a diagnostic line — can carry it. The
 * recorded output is scrubbed before it is stored.
 */
export function secretValues(source: NodeJS.ProcessEnv = process.env): string[] {
  return ["ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_API_KEY"]
    .map((key) => source[key])
    .filter((value): value is string => typeof value === "string" && value.length >= 8);
}

/** Replace every secret value in a text with a marker. */
export function redact(text: string, secrets: string[] = secretValues()): string {
  let output = text;
  for (const secret of secrets) output = output.split(secret).join("[redacted]");
  return output;
}

/**
 * Redact the secrets from a value of any shape.
 *
 * A tool call's input and a file the agent wrote can both carry the session's
 * credential, and both end up in the report, so they are scrubbed the same
 * way the CLI's own output is.
 */
export function redactDeep<T>(value: T, secrets: string[] = secretValues()): T {
  if (typeof value === "string") return redact(value, secrets) as unknown as T;
  if (Array.isArray(value)) return value.map((item) => redactDeep(item, secrets)) as unknown as T;
  if (value !== null && typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      output[key] = redactDeep(item, secrets);
    }
    return output as unknown as T;
  }
  return value;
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

/**
 * Collect every tool call the agent made, with its result when recorded.
 *
 * A `tool_result` in a later user message marks the call it answers. An error
 * result, or a denial recorded in the transcript, means the call did not take
 * effect: a Skill call that was refused cannot have loaded a skill. Calls with
 * no result keep `succeeded` undefined so older reports are not silently
 * rewritten as successes.
 */
export function collectToolUses(events: StreamEvent[]): ToolUse[] {
  const uses: ToolUse[] = [];
  for (const event of events) {
    if (event.type !== "assistant") continue;
    for (const block of event.message?.content ?? []) {
      if (block.type !== "tool_use" || !block.name) continue;
      uses.push({ id: block.id, name: block.name, input: block.input ?? {} });
    }
  }
  const results = new Map<string, { succeeded: boolean; refused: boolean }>();
  for (const event of events) {
    if (event.type !== "user") continue;
    for (const block of event.message?.content ?? []) {
      if (block.type !== "tool_result" || typeof block.tool_use_id !== "string") continue;
      const denied = typeof block.content === "string" && /requires approval|was denied|permission/i.test(block.content);
      results.set(block.tool_use_id, {
        succeeded: block.is_error !== true && !denied,
        refused: denied,
      });
    }
  }
  const denied = new Set(
    (events.find((event) => event.type === "result")?.permission_denials ?? [])
      .map((entry) => entry.tool_use_id)
      .filter((id): id is string => id !== undefined),
  );
  for (const use of uses) {
    if (use.id === undefined) continue;
    if (denied.has(use.id)) {
      use.succeeded = false;
      use.refused = true;
    } else {
      const result = results.get(use.id);
      if (result !== undefined) {
        use.succeeded = result.succeeded;
        if (result.refused) use.refused = true;
      }
    }
  }
  return uses;
}

/** The shell commands in a set of tool calls, in the order they were called. */
export function bashCommands(toolUses: ToolUse[]): string[] {
  return toolUses
    .filter((use) => use.name === "Bash")
    .map((use) => String(use.input.command ?? ""))
    .filter((command) => command.length > 0);
}

/**
 * The shell commands the CLI did not refuse.
 *
 * A refused call is in the transcript as a tool call, but nothing ran. The
 * result frame names each refusal by `tool_use_id`, so the two lists can be
 * separated. A call with no id cannot be matched to a refusal and is kept: the
 * harness does not assume a refusal it cannot prove.
 */
export function executedCommands(
  toolUses: ToolUse[],
  denials: Array<{ tool_use_id?: string }> = [],
): string[] {
  const refused = new Set(
    denials.map((denial) => denial.tool_use_id).filter((id): id is string => id !== undefined),
  );
  return bashCommands(toolUses.filter((use) => use.id === undefined || !refused.has(use.id)));
}
