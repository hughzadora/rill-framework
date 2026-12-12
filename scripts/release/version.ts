/**
 * Rill's release version policy.
 *
 * One SemVer version covers the whole release: the Skills bundle, the
 * compiler package, its schemas and templates, and the quality rules. There is
 * exactly one authoritative source, `plugin.json`; every other manifest is a
 * mirror derived from it (see `manifests.ts`).
 *
 * ## Bump rules
 *
 *  - **Breaking** — a `!` before the `:` on the subject line, or a
 *    `BREAKING CHANGE:` / `BREAKING-CHANGE:` footer in the commit body.
 *  - **Feature** — a `feat` commit.
 *  - **Routine** — anything else that changes released content.
 *
 * At `1.0.0` and above a breaking change bumps MAJOR. Below `1.0.0` a breaking
 * change bumps MINOR, which is what SemVer prescribes for pre-1.0: `0.y+1.0`.
 * `1.0.0` itself is a stability commitment and is never allocated
 * automatically; it is set explicitly with an Owner decision.
 *
 * ## The long numeric PATCH series
 *
 * A routine release increments PATCH by exactly one: `0.1.7` → `0.1.8` →
 * `0.1.9` → `0.1.10`. PATCH is a plain integer, never zero-padded, so `0.1.10`
 * is greater than `0.1.9` to every SemVer comparator. It resets to `0` only
 * when MINOR or MAJOR advances, which is standard SemVer and is why the series
 * can grow long: a project that ships routine changes keeps incrementing the
 * same PATCH line instead of inventing a MINOR bump to reset it.
 *
 * This module is pure. It receives the previous version and the commits in
 * range and returns the allocation; it never reads the clock or the network.
 */

export type Classification = "breaking" | "feature" | "routine";

/**
 * A commit as git reports it: the full message, not only the subject, and the
 * paths its own diff touched.
 *
 * The paths matter because the commit *type* alone does not say whether a
 * consumer is affected. A `docs:` commit that quotes `BREAKING CHANGE:` in
 * prose must not force a major bump; only a commit whose diff reaches released
 * content may classify the release.
 */
export type Commit = { message: string; paths: readonly string[]; sha?: string };

export type Allocation =
  | { ok: true; version: string; kind: "major" | "minor" | "patch"; classification: Classification; reason: string }
  | { ok: false; skipped: true; reason: string }
  | { ok: false; skipped?: false; reason: string };

/**
 * Paths a consumer actually receives: the Skills bundle the host discovers and
 * the compiler package a consumer installs. Everything else — README, scripts,
 * workflows, repository metadata — is Framework-internal and cannot justify a
 * release on its own.
 */
const RELEASED_PREFIXES = [
  "plugin.json",
  "plugins/rill-framework/",
  ".claude-plugin/",
  ".agents/plugins/",
  "packages/rill-compiler/",
];

/** Files inside a released prefix that do not reach a consumer. */
const UNRELEASED_WITHIN = [
  /\.test\.ts$/,
  /^plugins\/rill-framework\/hooks\/.*\.test\.[cm]?tsx?$/,
  /^packages\/rill-compiler\/fixtures\//,
  /^packages\/rill-compiler\/test\//,
  /^packages\/rill-compiler\/node_modules\//,
];

/** Whether any changed path carries content a consumer receives. */
export function touchesRelease(changedPaths: readonly string[]): boolean {
  return changedPaths.some((path) => {
    if (UNRELEASED_WITHIN.some((pattern) => pattern.test(path))) return false;
    return RELEASED_PREFIXES.some((prefix) => path === prefix || path.startsWith(prefix));
  });
}

export type SemVer = { major: number; minor: number; patch: number };

/** Parse a strict `MAJOR.MINOR.PATCH` version. Returns null for anything else. */
export function parseSemVer(value: string): SemVer | null {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(value.trim());
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]) };
}

export function formatSemVer(version: SemVer): string {
  return `${version.major}.${version.minor}.${version.patch}`;
}

/** Order two versions by SemVer precedence. */
export function compareSemVer(a: SemVer, b: SemVer): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch;
}

const SUBJECT = /^(?<type>[a-z]+)(?:\([^)]*\))?(?<bang>!)?:/;

function firstLine(message: string): string {
  return message.split("\n", 1)[0]?.trim() ?? "";
}

/**
 * A commit is breaking when its subject carries the `!` marker or its body
 * carries a `BREAKING CHANGE:` footer. Both are part of the Conventional
 * Commits contract, so the allocator reads the whole message.
 */
export function isBreaking(commit: Commit): boolean {
  const match = SUBJECT.exec(firstLine(commit.message));
  if (match?.groups?.bang === "!") return true;
  return /^BREAKING[ -]CHANGE:/m.test(commit.message);
}

export function isFeature(commit: Commit): boolean {
  return SUBJECT.exec(firstLine(commit.message))?.groups?.type === "feat";
}

/**
 * Classify a commit list; breaking beats feature beats routine.
 *
 * Only commits whose own diff touches released content count. A commit that
 * changes nothing a consumer receives cannot set the bump, even if its subject
 * carries `feat` or `!`.
 */
export function classify(commits: readonly Commit[]): Classification {
  const released = commits.filter((commit) => touchesRelease(commit.paths));
  if (released.some(isBreaking)) return "breaking";
  if (released.some(isFeature)) return "feature";
  return "routine";
}

export type ReleaseInput = {
  /** Commits between the previous release and the candidate head. */
  commits: readonly Commit[];
  /** Every path changed in that range, as git reports it. */
  changedPaths: readonly string[];
};

/**
 * Allocate the next version from `previous` and the release input.
 *
 * A range that touches no released path is skipped outright: a documentation
 * or workflow merge must not manufacture a version nobody receives. When it
 * does touch released content, the commit types decide the bump. The result is
 * always strictly greater than `previous`, so a retried release cannot reuse a
 * version and a tag can never move backwards.
 */
export function allocate(previous: string, input: ReleaseInput): Allocation {
  const parsed = parseSemVer(previous);
  if (!parsed) {
    return { ok: false, reason: `previous version ${JSON.stringify(previous)} is not MAJOR.MINOR.PATCH` };
  }
  if (input.commits.length === 0) {
    return { ok: false, skipped: true, reason: "no commits in range; nothing to allocate" };
  }
  if (!touchesRelease(input.changedPaths)) {
    return {
      ok: false,
      skipped: true,
      reason: "no released path changed: skills, hooks, plugin manifests, and the compiler package are untouched",
    };
  }
  const classification = classify(input.commits);
  const next: SemVer =
    classification === "breaking"
      ? parsed.major === 0
        ? { major: 0, minor: parsed.minor + 1, patch: 0 }
        : { major: parsed.major + 1, minor: 0, patch: 0 }
      : classification === "feature"
        ? { major: parsed.major, minor: parsed.minor + 1, patch: 0 }
        : { major: parsed.major, minor: parsed.minor, patch: parsed.patch + 1 };
  const kind =
    next.major !== parsed.major ? "major" : next.minor !== parsed.minor ? "minor" : "patch";
  return {
    ok: true,
    version: formatSemVer(next),
    kind,
    classification,
    reason:
      classification === "breaking" && parsed.major === 0
        ? "breaking change before 1.0.0 bumps MINOR (0.y+1.0) per SemVer"
        : `${classification} change bumps ${kind.toUpperCase()}`,
  };
}