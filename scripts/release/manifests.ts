/**
 * One authoritative version, derived mirrors.
 *
 * `plugin.json` is the single source of the Framework version. The plugin
 * mirror and the compiler package manifest repeat it, but never author it:
 * `sync` writes the canonical value into each mirror, and `check` fails when a
 * mirror disagrees. That is what stops manifest/tag/package drift.
 *
 * Only the `version` field is written. Every other shared field is validated
 * by `scripts/check.ts`, which already rejects a mirror that drifts from the
 * canonical manifest.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { parseSemVer } from "./version";

export const CANONICAL = "plugin.json";

/** Manifests whose `version` must equal the canonical version. */
export const MIRRORS = [
  "plugins/rill-framework/.claude-plugin/plugin.json",
  "packages/rill-compiler/package.json",
] as const;

export type ReleaseCheck = { ok: boolean; message: string };

function readManifest(root: string, path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(root, path), "utf8")) as Record<string, unknown>;
}

/**
 * Replace a manifest's top-level `version` value in place, leaving every other
 * byte of the file untouched.
 *
 * Re-serializing the whole document would reformat unrelated fields and bury
 * the release's actual change in noise, so the version's own text is
 * substituted instead. Only the `"version"` key at object depth 1 is eligible:
 * a nested object's `version` must not be mistaken for the manifest's.
 */
function writeVersion(root: string, path: string, version: string): void {
  const file = join(root, path);
  const text = readFileSync(file, "utf8");
  const span = topLevelVersionValue(text);
  if (!span) throw new Error(`${path} has no top-level "version" field to update`);
  const updated = `${text.slice(0, span.start)}"${version}"${text.slice(span.end)}`;
  const parsed = JSON.parse(updated) as Record<string, unknown>;
  if (parsed.version !== version) throw new Error(`${path} version substitution did not take effect`);
  writeFileSync(file, updated);
}

/**
 * The byte range of the top-level `"version"` string value, or null.
 *
 * A character scan rather than a regex: it tracks string state and object depth
 * so the key it finds is the manifest's own, and the value's range is exact
 * even when the file is minified. At depth 1, a string followed (after
 * whitespace) by `:` is a key; a string that is a value is returned when its
 * key is `version`.
 */
function topLevelVersionValue(text: string): { start: number; end: number } | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  let stringStart = -1;
  let pendingKey: string | null = null;

  const nextNonSpace = (from: number): string => {
    for (let j = from; j < text.length; j += 1) {
      if (!/\s/.test(text[j])) return text[j];
    }
    return "";
  };

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') {
        inString = false;
        const value = text.slice(stringStart + 1, i);
        if (depth === 1) {
          if (nextNonSpace(i + 1) === ":") pendingKey = value;
          else if (pendingKey === "version") return { start: stringStart, end: i + 1 };
        }
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      stringStart = i;
    } else if (ch === "{" || ch === "[") {
      depth += 1;
    } else if (ch === "}" || ch === "]") {
      depth -= 1;
      if (depth === 0) pendingKey = null;
    } else if (ch === "," && depth === 1) {
      pendingKey = null;
    }
  }
  return null;
}

/** The canonical version, or null when `plugin.json` has none or a malformed one. */
export function canonicalVersion(root: string): string | null {
  const manifest = readManifest(root, CANONICAL);
  const version = manifest.version;
  return typeof version === "string" && parseSemVer(version) ? version : null;
}

/**
 * Check that every mirror carries the canonical version.
 *
 * A malformed canonical version is itself a failure: the release policy cannot
 * allocate from a version no SemVer comparator understands.
 */
export function checkVersions(root: string): ReleaseCheck[] {
  const results: ReleaseCheck[] = [];
  const manifest = readManifest(root, CANONICAL);
  const version = manifest.version;
  if (typeof version !== "string" || !parseSemVer(version)) {
    results.push({
      ok: false,
      message: `${CANONICAL} version ${JSON.stringify(version)} is not MAJOR.MINOR.PATCH`,
    });
    return results;
  }
  for (const path of MIRRORS) {
    let mirror: Record<string, unknown>;
    try {
      mirror = readManifest(root, path);
    } catch (error) {
      results.push({ ok: false, message: `${path} unreadable: ${(error as Error).message}` });
      continue;
    }
    if (mirror.version !== version) {
      results.push({
        ok: false,
        message: `${path} version ${JSON.stringify(mirror.version)} differs from ${CANONICAL} ${JSON.stringify(version)}`,
      });
    }
  }
  if (results.length === 0) {
    results.push({ ok: true, message: `version ${version} agrees across ${CANONICAL} and ${MIRRORS.length} mirror(s)` });
  }
  return results;
}

/**
 * Write the canonical version into `plugin.json`, then into every mirror.
 *
 * This is the one place a version is authored. It returns the paths that
 * changed so the caller can stage exactly them.
 */
export function setVersion(root: string, version: string): string[] {
  if (!parseSemVer(version)) throw new Error(`refusing to write malformed version ${JSON.stringify(version)}`);
  const changed: string[] = [];
  const canonical = readManifest(root, CANONICAL);
  if (canonical.version !== version) {
    writeVersion(root, CANONICAL, version);
    changed.push(CANONICAL);
  }
  return [...changed, ...syncVersions(root)];
}

/**
 * The lockfile records the workspace package's version, so a version bump
 * must refresh it. Returns the lockfile path when it changed.
 *
 * Only the lockfile is regenerated: `--lockfile-only` skips installing, and
 * `--ignore-scripts` refuses to run anything. A full `bun install` here would
 * touch `node_modules` and execute lifecycle scripts from the tree being
 * released. The result is then asserted to differ only in the version line, so
 * a dependency drift can never ride along with a release.
 */
export function refreshLockfile(root: string): string | null {
  const lockPath = join(root, "bun.lock");
  if (!existsSync(lockPath)) return null;
  const before = readFileSync(lockPath, "utf8");
  try {
    execFileSync("bun", ["install", "--lockfile-only", "--ignore-scripts"], {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    throw new Error(`bun install --lockfile-only failed while refreshing the lockfile: ${(error as Error).message}`);
  }
  const after = readFileSync(lockPath, "utf8");
  if (after === before) return null;

  const stripVersion = (text: string) => text.replace(/^(\s*)"version":\s*"[^"]*",$/gm, '$1"version": ""');
  if (stripVersion(after) !== stripVersion(before)) {
    throw new Error("refreshing the lockfile changed more than the workspace version; refusing to release a dependency change");
  }
  return "bun.lock";
}

/**
 * Write the canonical version into every mirror, returning the paths that
 * changed. Idempotent: a second call after a successful sync changes nothing.
 */
export function syncVersions(root: string): string[] {
  const version = canonicalVersion(root);
  if (!version) throw new Error(`${CANONICAL} has no valid MAJOR.MINOR.PATCH version to sync`);
  const changed: string[] = [];
  for (const path of MIRRORS) {
    const manifest = readManifest(root, path);
    if (manifest.version === version) continue;
    writeVersion(root, path, version);
    changed.push(path);
  }
  return changed;
}

/** Absolute root for a repository, defaulting to the Framework checkout. */
export function repositoryRoot(from = import.meta.dir): string {
  return resolve(from, "../..");
}