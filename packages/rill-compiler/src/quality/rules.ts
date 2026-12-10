/**
 * Deterministic anti-bypass checks with local Semgrep.
 *
 * Shared by the repository's own gate (`scripts/rules.ts`) and the packaged
 * `rill-quality` bin. Nothing here assumes a repository layout: the caller
 * passes the root to scan, the config to use, and the scanner command.
 *
 * `no-cheating.yaml` holds targeted rules for the predictable ways an agent can
 * fake a pass: swallowed errors, fake success, weakened tests, type bypasses,
 * inline suppressions, hardcoded home paths, and floating promises. The
 * repository's fixtures assert both true positives and legitimate negatives.
 *
 * The scanner's JSON is not trusted by itself. A scan passes only when the
 * process exited for the expected reason, every requested target was actually
 * scanned, no scanner error or partial parse was reported, no rule was skipped,
 * and each finding has the documented shape. A nonzero exit, a nonempty
 * `errors` array, an empty `paths.scanned`, or a result that contradicts the
 * exit status is a failure, never an empty pass.
 *
 * ## Why targets come from Git
 *
 * The scan targets the tracked and untracked-but-not-ignored files Git reports,
 * never a filesystem walk. Two things that walk got wrong, both proven:
 *
 *   - A filesystem walk feeds generated build output (`dist`, `.output`,
 *     `.turbo`, `coverage`) to the scanner. Those files are gitignored because
 *     they are not source, and their findings are noise that can overflow the
 *     scanner's report and break the gate on a healthy tree.
 *   - Passing the root directory to the scanner instead is not the fix: its own
 *     enumeration honours `.gitignore` but silently drops `test/` directories,
 *     which would remove every test file from a gate whose job includes
 *     catching a weakened test. On this repository that is a 46-file scan
 *     against 50 real source files, with the four `test/*.test.ts` files the
 *     difference.
 *
 * `git ls-files --cached --others --exclude-standard` scoped to the root gives
 * both properties at once, and a Git failure is a failure rather than a
 * fallback to the walk that caused the defect.
 *
 * Two entries Git lists are not scan targets, and both are handled explicitly
 * rather than dropped:
 *
 *   - A symbolic link is skipped. Git lists the link and Semgrep refuses a
 *     symlink as a scanning root, so passing it would fail a clean tree; the
 *     file it points to is itself a target, so the link adds no coverage.
 *   - A submodule or embedded repository fails the gate. Git lists it as a
 *     gitlink (tracked) or as a bare `dir/` entry (untracked) and never the
 *     files inside it, so treating it as absent would let an unscanned tree
 *     read as a clean one. The path must be excluded deliberately to record
 *     that it is out of scope.
 */
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";
import { extname, join, relative, resolve, sep } from "node:path";

const PACKAGE_ROOT = resolve(import.meta.dir, "../..");

/** The scanner version the rules and fixtures were qualified against. */
export const SEMGREP_VERSION = "1.188.0";
/** The rule ids this runner knows how to qualify. */
export const RULES = [
  "rill-no-swallowed-error",
  "rill-no-fake-success",
  "rill-no-fake-success-expression",
  "rill-no-test-weakening",
  "rill-no-type-bypass",
  "rill-no-inline-suppression",
  "rill-no-project-path-in-reusable-code",
  "rill-no-floating-promise",
];
/** The rule config shipped with this package. */
export const DEFAULT_RULES_CONFIG = join(PACKAGE_ROOT, "quality", "no-cheating.yaml");

export type Finding = { rule: string; path: string; line: number; message: string };
export type Result = { ok: boolean; message: string };

export type ScanOptions = {
  /** Directory the scan is rooted at; defaults to the current directory. */
  root?: string;
  config?: string;
  exclude?: string[];
  env?: NodeJS.ProcessEnv;
  command?: string;
};

export type ScanOutcome = { findings: Finding[]; error?: string };

/** Whether the semgrep binary is runnable here. */
export function semgrepAvailable(command = "semgrep"): boolean {
  const probe = spawnSync(command, ["--version"], { encoding: "utf8" });
  return !probe.error && probe.status === 0;
}

type SemgrepError = { message?: unknown; code?: unknown; type?: unknown };
type SemgrepResult = {
  check_id?: unknown;
  path?: unknown;
  start?: { line?: unknown };
  extra?: { message?: unknown };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

function describeError(error: SemgrepError): string {
  const code = typeof error.code === "number" ? ` (code ${error.code})` : "";
  const message = typeof error.message === "string" ? error.message : JSON.stringify(error);
  return `${message}${code}`;
}

function describeTargets(targets: string[], root: string): string {
  const scanned = targets.map((target) => resolve(root, target));
  return scanned.length === 0 ? "(no targets)" : scanned.join(", ");
}

/**
 * Interpret one Semgrep run. This is pure so controlled failure cases can be
 * exercised without a real scanner; `scan` supplies the process result.
 *
 * Clean outcomes are exactly:
 *   - exit 0, no findings, no errors, no skipped rules, nonempty scanned scope;
 *   - exit 1, findings, no errors, no skipped rules, nonempty scanned scope.
 *
 * Everything else is an error. In particular a nonempty `errors` array is
 * fatal even when Semgrep exits 0: `PartialParsing` means a target was not
 * fully analyzed, so a clean-looking result cannot be trusted.
 */
export function interpretScan(
  status: number | null,
  stdout: string,
  stderr: string,
  targets: string[],
  options: ScanOptions = {},
): ScanOutcome {
  const root = options.root ?? process.cwd();
  if (status === null) {
    return {
      findings: [],
      error: `semgrep did not run: ${stderr.trim() || "no process status"}`,
    };
  }
  const output = stdout.trim();
  if (!output.startsWith("{")) {
    return {
      findings: [],
      error: `semgrep produced no JSON (exit ${status}): ${stderr.trim() || output || "empty output"}`,
    };
  }

  let body: unknown;
  try {
    body = JSON.parse(output);
  } catch (error) {
    return {
      findings: [],
      error: `semgrep JSON parse failed: ${(error as Error).message}`,
    };
  }
  if (!isRecord(body)) {
    return { findings: [], error: "semgrep JSON is not an object" };
  }
  if (body.version !== SEMGREP_VERSION) {
    return {
      findings: [],
      error: `semgrep version ${JSON.stringify(body.version)} does not match the pinned ${SEMGREP_VERSION}; upgrade deliberately and re-run the fixtures`,
    };
  }

  const results = body.results;
  const errors = body.errors;
  const paths = body.paths;
  const skippedRules = body.skipped_rules;
  if (!Array.isArray(results)) {
    return { findings: [], error: "semgrep JSON has no results array" };
  }
  if (!Array.isArray(errors)) {
    return { findings: [], error: "semgrep JSON has no errors array" };
  }
  if (!isRecord(paths) || !Array.isArray(paths.scanned)) {
    return { findings: [], error: "semgrep JSON has no paths.scanned array" };
  }
  if (!Array.isArray(skippedRules)) {
    return { findings: [], error: "semgrep JSON has no skipped_rules array" };
  }

  if (errors.length > 0) {
    return {
      findings: [],
      error: `semgrep reported ${errors.length} error(s): ${errors
        .map((error) => describeError(isRecord(error) ? error : { message: error }))
        .join("; ")}`,
    };
  }
  if (skippedRules.length > 0) {
    return {
      findings: [],
      error: `semgrep skipped ${skippedRules.length} rule(s): ${skippedRules.join(", ")}`,
    };
  }
  if (status !== 0 && status !== 1) {
    return {
      findings: [],
      error: `semgrep exited ${status}: ${stderr.trim() || "unexpected scanner failure"}`,
    };
  }
  if (status === 0 && results.length > 0) {
    return {
      findings: [],
      error: `semgrep exited 0 but reported ${results.length} finding(s); the exit status and results contradict each other`,
    };
  }
  if (status === 1 && results.length === 0) {
    return {
      findings: [],
      error: "semgrep exited 1 but reported no findings; the exit status and results contradict each other",
    };
  }

  const findings: Finding[] = [];
  for (const [index, raw] of results.entries()) {
    if (!isRecord(raw)) {
      return { findings: [], error: `semgrep result ${index} is not an object` };
    }
    const result = raw as SemgrepResult;
    const rule = typeof result.check_id === "string" ? result.check_id.split(".").pop() ?? "" : "";
    const path = result.path;
    const line = result.start?.line;
    if (!rule) return { findings: [], error: `semgrep result ${index} has no check_id` };
    if (typeof path !== "string" || path.length === 0) {
      return { findings: [], error: `semgrep result ${index} has no path` };
    }
    if (typeof line !== "number" || !Number.isInteger(line) || line < 1) {
      return { findings: [], error: `semgrep result ${index} has no positive start.line` };
    }
    findings.push({
      rule,
      path,
      line,
      message: typeof result.extra?.message === "string" ? result.extra.message : "",
    });
  }

  const scanned = paths.scanned.map(String);
  if (scanned.length === 0) {
    return {
      findings: [],
      error: `semgrep scanned no files for ${describeTargets(targets, root)}; an empty scan is not a pass`,
    };
  }
  const skipped = paths.skipped;
  if (skipped !== undefined) {
    if (!Array.isArray(skipped)) {
      return { findings: [], error: "semgrep JSON paths.skipped is not an array" };
    }
    if (skipped.length > 0) {
      return {
        findings: [],
        error: `semgrep skipped ${skipped.length} file(s): ${skipped
          .map((entry) => (isRecord(entry) ? String(entry.path ?? JSON.stringify(entry)) : String(entry)))
          .join(", ")}`,
      };
    }
  }

  const scannedAbs = scanned.map((path) => resolve(root, path));
  for (const target of targets) {
    const targetAbs = resolve(root, target);
    if (!existsSync(targetAbs)) {
      return { findings: [], error: `scan target does not exist: ${target}` };
    }
    if (lstatSync(targetAbs).isFile() !== true) {
      return {
        findings: [],
        error: `scan target must be a regular file, not a directory or symbolic link: ${target}; enumerate its source files`,
      };
    }
    if (!scannedAbs.includes(targetAbs)) {
      return {
        findings: [],
        error: `scan target was not scanned: ${target} (scanned ${scanned.length} file(s))`,
      };
    }
  }

  return { findings };
}

/**
 * Run the rules against targets and return findings.
 *
 * `--error` makes a finding exit 1, so the exit status and the JSON results
 * must agree. `--exclude` is passed separately from the targets so scope
 * validation only checks paths that were actually requested.
 *
 * The report is read from a file rather than from stdout. A scanner report
 * scales with the number of findings, and Node caps an inherited `spawnSync`
 * buffer at 1 MB: collecting it through the pipe turns a large-but-valid report
 * into `ENOBUFS`, which reports a scanner that never ran instead of the
 * findings that fired. `--json --output` writes the report to disk, leaves
 * stdout empty, and keeps the exit status it would have produced either way, so
 * nothing about the interpretation is lost. The report file is always removed.
 */
export function scan(targets: string[], options: ScanOptions = {}): ScanOutcome {
  const root = options.root ?? process.cwd();
  const reportDir = mkdtempSync(join(tmpdir(), "rill-quality-"));
  const report = join(reportDir, "semgrep.json");
  try {
    const args = [
      "scan",
      "--config",
      options.config ?? DEFAULT_RULES_CONFIG,
      "--json",
      "--output",
      report,
      "--quiet",
      "--error",
      "--disable-version-check",
      ...(options.exclude ?? []).flatMap((path) => ["--exclude", path]),
      ...targets,
    ];
    const res = spawnSync(options.command ?? "semgrep", args, {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, SEMGREP_SEND_METRICS: "off", ...options.env },
      // Stderr is the diagnostic channel and is bounded; the findings go to the
      // report file, so nothing unbounded is read through this pipe.
      maxBuffer: MAX_STDERR_BYTES,
    });
    if (res.error) return { findings: [], error: res.error.message };
    const stdout = res.stdout ?? "";
    let body: string;
    try {
      body = readFileSync(report, "utf8");
    } catch (error) {
      return {
        findings: [],
        error: `scanner wrote no report (exit ${res.status ?? "unknown"}): ${(error as Error).message}${
          stdout.trim() || res.stderr?.trim() ? `; output: ${(stdout.trim() || res.stderr?.trim() || "").slice(0, REPORT_SNIPPET_BYTES)}` : ""
        }`,
      };
    }
    return interpretScan(res.status, body, res.stderr ?? "", targets, { ...options, root });
  } finally {
    rmSync(reportDir, { recursive: true, force: true });
  }
}

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

/**
 * The largest scanner stderr captured before the process is reported as failed.
 *
 * Stderr carries the diagnostic message, which is quoted in full in an error.
 * A scanner whose diagnostics exceed this is still a failure; the message says
 * which and keeps a snippet, rather than being truncated silently.
 */
const MAX_STDERR_BYTES = 1024 * 1024;

/** How much scanner output an error message quotes verbatim. */
const REPORT_SNIPPET_BYTES = 500;

/** What the enumeration needs from Git: tracked and unignored files, NUL-separated. */
const GIT_LIST = ["ls-files", "--cached", "--others", "--exclude-standard", "-z"];

/** The exit status Git uses for "not a work tree", and the reason quoted to the caller. */
const GIT_NOT_A_REPOSITORY = 128;

/**
 * Whether a path is a source file the rules apply to.
 *
 * A generated file the project already tracks is still source for this gate: the
 * rules fire on what the repository keeps, and a tracked generated file whose
 * contents trip a rule is a real finding the project must resolve.
 */
function isSourceFile(path: string): boolean {
  return SOURCE_EXTENSIONS.has(extname(path));
}

/**
 * Enumerate the source files under `root`, skipping the given
 * repository-relative directories. Explicit files are passed to Semgrep so its
 * default ignore patterns cannot silently drop a test directory from the scan.
 *
 * The set comes from Git scoped to `root`, so gitignored build output is
 * excluded and tests are included (see the module comment for why each half
 * matters). A `root` outside a work tree is a failure: falling back to a
 * filesystem walk is what reintroduced the build-output defect, so the caller
 * is told to point `--root` at a Git checkout instead.
 *
 * Symbolic links are not returned: Semgrep refuses a symlink as a scanning
 * root, and the file it points to is a target in its own right.
 */
export function sourceFiles(root: string, exclude: string[] = []): string[] {
  return enumerate(resolve(root), exclude).files;
}

/**
 * What the gate needs from Git at one root: the source files it can scan and
 * the separate repositories it cannot.
 *
 * A nested repository is listed as a gitlink when tracked and as a bare `dir/`
 * entry when untracked; neither carries the files behind it, so both are
 * returned as `repositories` rather than silently disappearing into the
 * extension filter.
 */
function enumerate(
  rootAbs: string,
  exclude: string[],
): { files: string[]; repositories: string[] } {
  const excluded = exclude.map((path) => resolve(rootAbs, path));
  const isExcluded = (absolute: string) =>
    excluded.some((path) => absolute === path || absolute.startsWith(`${path}${sep}`));
  const listed = listGitFiles(rootAbs);
  const files: string[] = [];
  for (const absolute of listed.files) {
    if (isExcluded(absolute) || !isSourceFile(absolute)) continue;
    if (lstatSync(absolute, { throwIfNoEntry: false })?.isFile() !== true) continue;
    files.push(absolute);
  }
  const repositories = [...listed.repositories, ...listGitLinks(rootAbs)].filter(
    (absolute) => !isExcluded(absolute),
  );
  return { files: files.sort(), repositories: [...new Set(repositories)].sort() };
}

/**
 * The entries Git reports at `root`, split into scannable files and separate
 * repositories, as absolute paths.
 *
 * Spawning `git` from within `rootAbs` makes every relative path it prints
 * resolve against that root, whatever the invoking process's own working
 * directory is: an absolute root therefore lists the root's own files, and a
 * consumer running the packaged CLI from outside the project still resolves
 * paths inside it. The pathspec scopes the listing to `root`, so a root that is
 * a subdirectory of a larger work tree reports only its own files.
 *
 * An untracked embedded repository is the one entry Git collapses to a bare
 * `dir/`; every ordinary untracked directory is listed file by file, so a
 * trailing slash identifies a separate repository precisely.
 */
function listGitFiles(rootAbs: string): { files: string[]; repositories: string[] } {
  let raw: string;
  try {
    raw = execFileSync("git", [...GIT_LIST, "--", rootAbs], {
      cwd: rootAbs,
      encoding: "utf8",
      // A large repository produces a large listing; the enumeration fails
      // loudly rather than truncating the scan scope.
      maxBuffer: MAX_LISTING_BYTES,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const status = (error as { status?: number }).status;
    const stderr = String((error as { stderr?: Buffer | string }).stderr ?? "").trim();
    if (status === GIT_NOT_A_REPOSITORY) {
      throw new Error(
        `${rootAbs} is not a git work tree, so the repository's own ignore rules cannot decide what is source; ` +
          "point --root at a Git checkout",
      );
    }
    throw new Error(`git could not list files under ${rootAbs}: ${stderr || (error as Error).message}`);
  }
  // Git prints every path relative to the directory it ran in, which is `root`
  // rather than the invoking process's directory. Resolving against the
  // invoking cwd instead puts the project's files in the wrong place — the
  // Framework's tree, in the case that found this — and the scan then targets
  // files that do not exist, which is reported as an invalid scanning root.
  // `-z` makes the NUL split exact, so the path is used verbatim: trimming it
  // would rewrite a legal leading or trailing space into a different file.
  const files: string[] = [];
  const repositories: string[] = [];
  for (const entry of raw.split("\0")) {
    if (entry.length === 0) continue;
    if (entry.endsWith("/")) repositories.push(resolve(rootAbs, entry));
    else files.push(resolve(rootAbs, entry));
  }
  return { files, repositories };
}

/** The largest source-file listing captured before enumeration fails. */
const MAX_LISTING_BYTES = 64 * 1024 * 1024;

/** What the gitlink enumeration needs from Git: tracked entries with their mode. */
const GIT_STAGE = ["ls-files", "--stage", "-z"];

/** The Git file mode that marks a gitlink rather than a blob. */
const GITLINK_MODE = "160000";

/**
 * The gitlinks Git reports at `root`, as absolute paths.
 *
 * A submodule and an embedded repository are both recorded as a gitlink: Git
 * tracks the link and none of the content behind it. The gate cannot scan that
 * content, so it reports the path instead of letting an unscanned tree pass.
 */
function listGitLinks(rootAbs: string): string[] {
  let raw: string;
  try {
    raw = execFileSync("git", [...GIT_STAGE, "--", rootAbs], {
      cwd: rootAbs,
      encoding: "utf8",
      maxBuffer: MAX_LISTING_BYTES,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    throw new Error(`git could not list submodules under ${rootAbs}: ${(error as Error).message}`);
  }
  const links: string[] = [];
  for (const entry of raw.split("\0")) {
    // Each entry is `<mode> <object> <stage>\t<path>`; `-z` disables quoting.
    const tab = entry.indexOf("\t");
    if (tab < 0 || entry.slice(0, GITLINK_MODE.length) !== GITLINK_MODE) continue;
    links.push(resolve(rootAbs, entry.slice(tab + 1)));
  }
  return links.sort();
}

/** Rule ids declared by a Semgrep config file, in file order. */
export function readRuleIds(configPath: string, options: Pick<ScanOptions, "root"> = {}): string[] {
  const root = options.root ?? process.cwd();
  const text = readFileSync(resolve(root, configPath), "utf8");
  return [...text.matchAll(/^\s*-\s*id:\s*([A-Za-z0-9_-]+)\s*$/gm)].map((match) => match[1]);
}

/** Rule ids and the exact lines where a fixture expects them. */
export function annotatedFindings(text: string): Array<{ rule: string; line: number }> {
  const out: Array<{ rule: string; line: number }> = [];
  text.split("\n").forEach((line, index) => {
    for (const match of line.matchAll(/ruleid:\s*(rill-[a-z-]+)/g)) {
      out.push({ rule: match[1], line: index + 1 });
    }
  });
  return out;
}

/** Rule ids named by `ruleid:` annotations in a fixture file. */
export function annotatedRules(text: string): Set<string> {
  return new Set(annotatedFindings(text).map((entry) => entry.rule));
}

/** Fail closed when the config and the RULES list disagree. */
export function ruleConfigMismatch(
  config: string,
  options: Pick<ScanOptions, "root"> = {},
): Result | null {
  let configured: string[];
  try {
    configured = readRuleIds(config, options);
  } catch (error) {
    return { ok: false, message: `rule config ${config} is unreadable: ${(error as Error).message}` };
  }
  const missing = RULES.filter((id) => !configured.includes(id));
  const extra = configured.filter((id) => !RULES.includes(id));
  if (missing.length === 0 && extra.length === 0) return null;
  return {
    ok: false,
    message: `rule config and RULES disagree: missing [${missing.join(", ")}], extra [${extra.join(", ")}]`,
  };
}

/**
 * Scan a project's own source.
 *
 * The target set already excludes generated output, dependencies, and ignored
 * files, because it is what Git reports: only an explicit exclusion the caller
 * passes removes anything further. A gitlink is a failure rather than a silent
 * skip: Git lists the link and not the files inside it, so dropping it would
 * make an unscanned tree read as a clean one. Excluding the path records that
 * the separate repository is out of this gate's scope.
 */
export function checkRepository(
  available = semgrepAvailable(),
  options: ScanOptions = {},
): Result[] {
  if (!available) {
    return [
      {
        ok: false,
        message:
          "semgrep is not installed; install Semgrep Community Edition (e.g. `uv tool install semgrep`) before running the quality gate",
      },
    ];
  }
  const root = options.root ?? process.cwd();
  const rootAbs = resolve(root);
  const config = options.config ?? DEFAULT_RULES_CONFIG;
  const mismatch = ruleConfigMismatch(config, { root });
  if (mismatch) return [mismatch];
  let listed: { files: string[]; repositories: string[] };
  try {
    listed = enumerate(rootAbs, options.exclude ?? []);
  } catch (error) {
    return [{ ok: false, message: `cannot enumerate source files under ${root}: ${(error as Error).message}` }];
  }
  // A separate repository is reported before the empty check, so a tree that
  // holds only a submodule names the real reason rather than "no source files".
  if (listed.repositories.length > 0) {
    return listed.repositories.map((absolute) => {
      const path = relative(rootAbs, absolute);
      return {
        ok: false,
        message:
          `${path} is a separate repository (a submodule or embedded checkout); this gate cannot vouch for content it did not scan. ` +
          `Run the gate in that repository, or pass --exclude ${path} to record it as out of scope`,
      };
    });
  }
  const files = listed.files;
  if (files.length === 0) {
    return [{ ok: false, message: "no source files found to scan" }];
  }
  const scanResult = scan(files, { ...options, root, config, exclude: [] });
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
