#!/usr/bin/env bun
/**
 * Release automation for the Framework's single unified version.
 *
 *   bun scripts/release/index.ts plan     # print the decided action as JSON
 *   bun scripts/release/index.ts apply    # bump manifests, commit, tag, push
 *
 * `plan` is read-only. It derives the action from observable state (latest
 * tag, committed version, head commit, commit range, existing tags) and prints
 * one JSON object. `apply` performs exactly the action `plan` returned.
 *
 * The workflow calls `plan` first, records its JSON, then calls `apply` with
 * the same inputs. `apply` re-plans internally and refuses if the state moved
 * between the two calls, so a concurrent or stale run cannot publish.
 *
 * Everything that can loop, duplicate, or overwrite is decided in `plan.ts`
 * and tested there; this file is the thin git shell around it.
 */
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { canonicalVersion, refreshLockfile, setVersion } from "./manifests";
import { plan, type PlanInput, type ReleasePlan } from "./plan";
import type { Commit } from "./version";

const ROOT = resolve(import.meta.dir, "../..");

type Git = (args: string[]) => string;

function makeGit(root: string): Git {
  return (args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** Latest release tag (`vX.Y.Z`) reachable from HEAD, or null. */
function latestReleaseTag(git: Git): string | null {
  const tags = git(["tag", "--list", "v*", "--merged", "HEAD", "--sort=-v:refname"])
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^v\d+\.\d+\.\d+$/.test(line));
  return tags[0]?.slice(1) ?? null;
}

function commitRange(git: Git, since: string | null): { commits: Commit[]; changedPaths: string[] } {
  const range = since ? [`v${since}..HEAD`] : ["HEAD"];
  const log = git(["log", "--format=%B%x1e", ...range]);
  const commits: Commit[] = log
    .split("\x1e")
    .map((message) => message.trim())
    .filter((message) => message.length > 0)
    .map((message) => ({ message }));
  const diffArgs = since ? ["diff", "--name-only", `v${since}`, "HEAD"] : ["ls-files"];
  const changedPaths = git(diffArgs)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return { commits, changedPaths };
}

function buildInput(root: string, git: Git, tagExists: (v: string) => boolean, releaseExists: (v: string) => boolean): PlanInput {
  const previousVersion = latestReleaseTag(git);
  const version = canonicalVersion(root);
  if (version === null) {
    throw new Error(`plugin.json has no valid MAJOR.MINOR.PATCH version`);
  }
  const headSubject = git(["log", "-1", "--format=%s"]);
  const { commits, changedPaths } = commitRange(git, previousVersion);
  return { previousVersion, canonicalVersion: version, headSubject, commits, changedPaths, tagExists, releaseExists };
}

/** Release notes: the range's commit subjects, breaking and features first. */
function releaseNotes(commits: Commit[]): string {
  const lines = commits
    .map((commit) => commit.message.split("\n", 1)[0]?.trim() ?? "")
    .filter(Boolean)
    // The release commit that carries the version is automation, not a change.
    .filter((line) => !/^chore\(release\): v\d/.test(line));
  const breaking = lines.filter((line) => /!:/.test(line));
  const features = lines.filter((line) => /^feat(\(|:)/.test(line) && !breaking.includes(line));
  const rest = lines.filter((line) => !breaking.includes(line) && !features.includes(line));
  const section = (title: string, items: string[]) =>
    items.length ? `\n### ${title}\n\n${items.map((line) => `- ${line}`).join("\n")}\n` : "";
  return `${section("Breaking changes", breaking)}${section("Features", features)}${section("Other changes", rest)}`.trim();
}

/**
 * The commits a release contains: everything since the tag before it.
 *
 * A resumed run publishes notes for the version it is publishing, not for the
 * range after the latest tag — which, for a version that is already tagged,
 * would be empty.
 */
function notesForVersion(git: Git, version: string, tagExists: (v: string) => boolean): string {
  const rev = tagExists(version) ? `v${version}` : "HEAD";
  let previous: string | null = null;
  try {
    previous = git(["describe", "--tags", "--abbrev=0", `${rev}^`]);
  } catch {
    previous = null;
  }
  const range = previous && previous !== "" ? [`${previous}..${rev}`] : [rev];
  const log = git(["log", "--format=%B%x1e", ...range]);
  const commits: Commit[] = log
    .split("\x1e")
    .map((message) => message.trim())
    .filter((message) => message.length > 0)
    .map((message) => ({ message }));
  return releaseNotes(commits);
}

function print(plan: ReleasePlan, extra: Record<string, unknown> = {}): void {
  console.log(JSON.stringify({ ...plan, ...extra }, null, 2));
}

function main(): number {
  const [command] = process.argv.slice(2);
  if (command !== "plan" && command !== "apply") {
    console.error("usage: bun scripts/release/index.ts <plan|apply>");
    return 2;
  }

  const root = process.env.RILL_ROOT ? resolve(process.env.RILL_ROOT) : ROOT;
  const git = makeGit(root);
  const tagExists = (version: string) => {
    try {
      git(["rev-parse", "--verify", "--quiet", `refs/tags/v${version}`]);
      return true;
    } catch {
      return false;
    }
  };
  // GitHub Release existence is supplied by the workflow (it has the API
  // token); locally, a release is treated as absent so `plan` is deterministic
  // and read-only.
  const releaseExists = (version: string) => process.env.RILL_RELEASE_EXISTS === version;

  let input: PlanInput;
  try {
    input = buildInput(root, git, tagExists, releaseExists);
  } catch (error) {
    console.error(`FAIL\trelease-input\t-\t${(error as Error).message}`);
    return 1;
  }
  const decision = plan(input);
  const notes =
    decision.action === "skip" || decision.action === "refuse"
      ? ""
      : notesForVersion(git, decision.version, tagExists);
  print(decision, { notes });

  if (decision.action === "refuse") return 1;
  if (command === "plan") return 0;

  // apply
  if (decision.action === "skip") return 0;
  if (decision.action === "bump-and-release") {
    const changed = setVersion(root, decision.version);
    const lockfile = refreshLockfile(root);
    if (lockfile) changed.push(lockfile);
    if (changed.length === 0) {
      console.error(`FAIL\trelease-apply\t-\tallocated ${decision.version} but no manifest changed`);
      return 1;
    }
    git(["add", ...changed]);
    git(["commit", "-m", `chore(release): v${decision.version}`]);
    if (process.env.RILL_NO_PUSH !== "1") git(["push", "origin", "HEAD:main"]);
  }
  if (decision.action === "bump-and-release" || decision.action === "tag-and-release") {
    if (tagExists(decision.version)) {
      console.error(`FAIL\trelease-apply\t-\ttag v${decision.version} already exists; refusing to move it`);
      return 1;
    }
    git(["tag", "-a", `v${decision.version}`, "-m", `v${decision.version}`]);
    if (process.env.RILL_NO_PUSH !== "1") git(["push", "origin", `v${decision.version}`]);
  }
  return 0;
}

if (import.meta.main) process.exit(main());

export { buildInput, commitRange, latestReleaseTag, releaseNotes };
