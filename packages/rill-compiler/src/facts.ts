/**
 * Fact collection: read consumer-owned canonical manifests.
 *
 * Templates never invent facts. Everything rendered is either in the validated
 * input document or read here from a consumer-owned canonical file. A missing
 * or malformed canonical file is a structured diagnostic, not a fallback value.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Diagnostic, ProjectInput } from "./types";

export type Facts = {
  /** Version from the declared version source. */
  version: string;
  /** Maturity and README status markers from repo-metadata.json. */
  maturity: string;
  statusMarkers: string[];
  /** Writable description from repo-metadata.json, when present. */
  repoDescription: string | null;
  /** Actual `git remote get-url origin` owner/repo, when it can be resolved. */
  origin: string | null;
};

export type FactResult = { facts?: Facts; diagnostics: Diagnostic[] };

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Extract owner/repo from a git remote URL. */
export function parseOrigin(url: string): string | null {
  const ssh = /^git@[^:]+:([^/]+)\/(.+?)(?:\.git)?$/.exec(url);
  if (ssh) return `${ssh[1]}/${ssh[2]}`;
  const https = /^https?:\/\/[^/]+\/([^/]+)\/(.+?)(?:\.git)?$/.exec(url);
  if (https) return `${https[1]}/${https[2]}`;
  return null;
}

export function collectFacts(input: ProjectInput, repoRoot: string): FactResult {
  const diagnostics: Diagnostic[] = [];
  const readRepo = (path: string) => resolve(join(repoRoot, path));

  let version: string | undefined;
  let maturity: string | undefined;
  let statusMarkers: string[] = [];
  let repoDescription: string | null = null;

  const versionSourcePath = readRepo(input.references["version-source"] ?? input.references["package-manifest"]);
  try {
    const manifest = readJson(versionSourcePath) as Record<string, unknown>;
    if (typeof manifest.version === "string" && manifest.version.length > 0) {
      version = manifest.version;
    } else {
      diagnostics.push({
        code: "fact-missing-version",
        severity: "error",
        path: input.references["version-source"] ?? input.references["package-manifest"],
        message: "version source manifest has no non-empty version field",
      });
    }
  } catch (error) {
    diagnostics.push({
      code: "fact-unreadable-version-source",
      severity: "error",
      path: input.references["version-source"] ?? input.references["package-manifest"],
      message: `cannot read version source: ${(error as Error).message}`,
    });
  }

  try {
    const meta = readJson(readRepo(input.references["repo-metadata"])) as Record<string, any>;
    maturity = typeof meta.identity?.maturity === "string" ? meta.identity.maturity : undefined;
    statusMarkers = Array.isArray(meta.readme_markers) ? meta.readme_markers.map(String) : [];
    repoDescription =
      typeof meta.writable?.description === "string" ? meta.writable.description : null;
    if (!maturity) {
      diagnostics.push({
        code: "fact-missing-maturity",
        severity: "error",
        path: input.references["repo-metadata"],
        message: "repo-metadata.json has no identity.maturity",
      });
    }
  } catch (error) {
    diagnostics.push({
      code: "fact-unreadable-repo-metadata",
      severity: "error",
      path: input.references["repo-metadata"],
      message: `cannot read repo metadata: ${(error as Error).message}`,
    });
  }

  if (diagnostics.length > 0) return { diagnostics };

  return {
    facts: {
      version: version as string,
      maturity: maturity as string,
      statusMarkers,
      repoDescription,
      origin: null,
    },
    diagnostics,
  };
}

/** Resolve the checkout's origin without spawning git: read .git/config directly. */
export function readOrigin(repoRoot: string): string | null {
  try {
    const config = readFileSync(join(repoRoot, ".git", "config"), "utf8");
    const match = /\[remote "origin"\][^[]*url\s*=\s*(\S+)/.exec(config);
    return match ? parseOrigin(match[1]) : null;
  } catch {
    return null;
  }
}

export { readJson };
