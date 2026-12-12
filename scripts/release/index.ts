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
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { canonicalVersion, refreshLockfile, setVersion } from "./manifests";
import { plan, releaseCommitVersion, type PlanInput, type ReleasePlan } from "./plan";
import type { Commit } from "./version";

const ROOT = resolve(import.meta.dir, "../..");

type Git = (args: string[]) => string;

function makeGit(root: string): Git {
  return (args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/** Whether a tracked path has uncommitted changes in the working tree. */
function isDirty(git: Git, path: string): boolean {
  return git(["status", "--porcelain", "--", path]).length > 0;
}

/**
 * Whether a remote release branch already carries this exact version bump.
 *
 * A run can push the branch and then fail before opening its pull request. A
 * retry derives a new commit (timestamps differ), so it cannot fast-forward
 * onto the orphan branch and must never force-update one. Instead, when the
 * remote tip is already a commit that set this version, reuse it: every file
 * the automation writes must match the tree being prepared here.
 *
 * If the branch exists with different content, refuse. That is another
 * release's branch or a hand edit; overwriting it is not safe.
 */
function remoteBranchMatchesVersion(
  git: Git,
  branch: string,
  version: string,
): boolean {
  // Fetch only for inspection: a branch that does not qualify must stay
  // untouched, and the local ref is never forced onto it. `git fetch` with an
  // explicit refspec fails when the remote has no such branch.
  try {
    git(["fetch", "origin", `refs/heads/${branch}:refs/remotes/origin/${branch}`]);
  } catch {
    return false;
  }
  const tip = git(["rev-parse", `refs/remotes/origin/${branch}`]);
  const subject = git(["log", "-1", "--format=%s", tip]);
  if (releaseCommitVersion(subject) !== version) {
    throw new Error(`release branch ${branch} is not a v${version} bump; refusing to overwrite it`);
  }
  const remoteTree = git(["rev-parse", `${tip}^{tree}`]);
  const localTree = git(["rev-parse", "HEAD^{tree}"]);
  if (remoteTree !== localTree) {
    throw new Error(`release branch ${branch} carries a v${version} bump with different content; refusing to overwrite it`);
  }
  // The commit itself must be the only difference from the base we started
  // from; a branch carrying other work must not be mistaken for this bump.
  const base = git(["rev-parse", "HEAD^"]);
  if (git(["rev-parse", `${tip}^`]) !== base) {
    throw new Error(`release branch ${branch} is not based on the current release base; refusing to overwrite it`);
  }
  return true;
}

/** The paths a bump writes; a release must never fold in unrelated edits. */
const RELEASE_WRITES = ["plugin.json", "plugins/rill-framework/.claude-plugin/plugin.json", "packages/rill-compiler/package.json", "bun.lock", "README.md", "packages/rill-compiler/README.md"] as const;

/**
 * The body the release automation uses for its version pull request.
 *
 * It says what the PR is and what the merge triggers, so a reviewer reading it
 * on the repository knows that merging — not approving the PR — is what
 * publishes this version.
 */
const RELEASE_PR_BODY = [
  "The release automation's version commit.",
  "",
  "Merging this pull request lets the release workflow tag the version and publish its assets. No manual steps are required.",
  "",
  "🤖 Generated with [Claude Code](https://claude.com/claude-code)",
].join("\n");

function assertReleaseTreeClean(git: Git, root: string): void {
  const dirty = RELEASE_WRITES.filter((path) => existsSync(join(root, path)) && isDirty(git, path));
  if (dirty.length > 0) throw new Error(`refusing to release with uncommitted changes in ${dirty.join(", ")}`);
}

function snapshot(root: string): Map<string, Buffer> {
  const saved = new Map<string, Buffer>();
  for (const path of RELEASE_WRITES) {
    if (existsSync(join(root, path))) saved.set(path, readFileSync(join(root, path)));
  }
  return saved;
}

function restore(saved: Map<string, Buffer> | null, root: string): void {
  for (const [path, bytes] of saved ?? []) writeFileSync(join(root, path), bytes);
}

/** Latest release tag (`vX.Y.Z`) reachable from HEAD, or null. */
function latestReleaseTag(git: Git): string | null {
  const tags = git(["tag", "--list", "v*", "--merged", "HEAD", "--sort=-v:refname"])
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^v\d+\.\d+\.\d+$/.test(line));
  return tags[0]?.slice(1) ?? null;
}

/**
 * Regenerate every derived README declared by a `rill-compiler.json` in the
 * checkout, returning the paths whose renders changed.
 *
 * The render is deterministic and offline, so regeneration is a no-op when a
 * README does not mention the version. The package's own README has its own
 * compiler input and version source, so a bump must rebuild both it and the
 * root README or the released tree fails `bun run check`. Only paths the
 * compiler writes are staged — never unrelated hand edits.
 */
function regenerateReadmes(root: string, git: Git): string[] {
  const cli = join(root, "packages/rill-compiler/bin/rill-compiler.ts");
  if (!existsSync(cli)) return [];
  // Only project-level input documents: fixtures under packages/rill-compiler
  // are test data with their own relative references and must never be built
  // as part of a Framework release.
  const configs = git(["ls-files", "rill-compiler.json", "*/rill-compiler.json"])
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line === "rill-compiler.json" || line === "packages/rill-compiler/rill-compiler.json");
  const changed: string[] = [];
  for (const config of configs) {
    const projectRoot = join(root, config, "..");
    execFileSync("bun", [cli, "build", "--config", join(root, config), "--root", projectRoot], {
      cwd: projectRoot,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const output = JSON.parse(readFileSync(join(root, config), "utf8")) as {
      references?: { outputs?: Array<{ path: string }> };
    };
    for (const doc of output.references?.outputs ?? []) {
      const path = join(config, "..", doc.path);
      if (isDirty(git, path) && !changed.includes(path)) changed.push(path);
    }
  }
  return changed;
}

/**
 * The commits in range, each with the paths its own diff touched.
 *
 * The paths are per commit, not the range's union: a commit's type may only
 * classify the release when that commit actually reaches released content.
 * `\x1e` and `\x1f` separate records and messages from their file lists.
 */
function commitRange(git: Git, since: string | null): { commits: Commit[]; changedPaths: string[] } {
  const range = since ? [`v${since}..HEAD`] : ["HEAD"];
  const log = git(["log", "--no-renames", "--format=%x1e%H%x1f%B%x1f", "--name-only", ...range]);
  const commits: Commit[] = log
    .split("\x1e")
    .map((record) => record.trim())
    .filter((record) => record.length > 0)
    .map((record) => {
      const [sha = "", message = "", files = ""] = record.split("\x1f", 3);
      return {
        sha: sha.trim(),
        message: message.trim(),
        paths: files
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line.length > 0),
      };
    });
  // The range's net diff, not the union of per-commit paths: a change made and
  // reverted inside the range must not manufacture a release. `--no-renames`
  // reports both sides of a rename, so a renamed released file is never hidden.
  const diffArgs = since ? ["diff", "--no-renames", "--name-only", `v${since}`, "HEAD"] : ["ls-files"];
  const changedPaths = git(diffArgs)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  return { commits, changedPaths };
}

type ReleaseState = boolean | null;

function buildInput(
  root: string,
  git: Git,
  tagExists: (v: string) => boolean,
  releaseExists: (v: string) => ReleaseState,
): PlanInput {
  const previousVersion = latestReleaseTag(git);
  const version = canonicalVersion(root);
  if (version === null) {
    throw new Error(`plugin.json has no valid MAJOR.MINOR.PATCH version`);
  }
  const headSubject = git(["log", "-1", "--format=%s"]);
  const headCommit = git(["rev-parse", "HEAD"]);
  const { commits, changedPaths } = commitRange(git, previousVersion);
  // A commit whose subject carries the canonical version is the automation's
  // own release commit; only its presence may authorise resuming that version.
  // `git log` lists newest first, so the last match is the oldest commit that
  // bumped to this version — the one to tag when a pull request merged it.
  const releaseCommits = commits.filter(
    (commit) => releaseCommitVersion(commit.message.split("\n", 1)[0] ?? "") === version,
  );
  const canonicalReleaseCommit = releaseCommits.at(-1)?.sha ?? null;
  return {
    previousVersion,
    canonicalVersion: version,
    headCommit,
    headSubject,
    canonicalReleaseCommit,
    commits,
    changedPaths,
    tagExists,
    releaseExists,
  };
}

/** Release notes: the range's commit subjects, breaking and features first. */
export function releaseNotes(commits: Commit[]): string {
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
 * The commits a release contains: everything since the tag before `rev`.
 *
 * `rev` is the exact commit being released, not always HEAD. A resumed tag may
 * point at an ancestor (the release commit), and notes computed to HEAD would
 * advertise later commits that are not part of this release.
 */
function notesForRevision(git: Git, rev: string): string {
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
    .map((message) => ({ message, paths: [] }));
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
  // token) as a list of versions. Locally, or when the token is absent, the
  // state is unknown (null), never "absent" — a local run must not pretend a
  // published release is missing.
  const knownReleases = (process.env.RILL_RELEASES ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
  const releaseExists = (version: string): ReleaseState =>
    process.env.RILL_RELEASE_STATE === "known" ? knownReleases.includes(version) : null;

  let input: PlanInput;
  try {
    input = buildInput(root, git, tagExists, releaseExists);
  } catch (error) {
    console.error(`FAIL\trelease-input\t-\t${(error as Error).message}`);
    return 1;
  }
  const decision = plan(input);
  // The workflow planned once and then calls `apply`. If the state moved in
  // between, the recorded action or version would no longer describe what
  // `apply` is about to do; refuse instead of publishing something else.
  const expectedAction = process.env.RILL_EXPECT_ACTION;
  const expectedVersion = process.env.RILL_EXPECT_VERSION;
  if (command === "apply" && expectedAction !== undefined) {
    const actualVersion = "version" in decision ? decision.version : "";
    if (expectedAction !== decision.action || (expectedVersion !== undefined && expectedVersion !== actualVersion)) {
      console.error(
        `FAIL\trelease-apply\t-\tstate changed since planning: expected ${expectedAction} ${expectedVersion ?? ""}, now ${decision.action} ${actualVersion}`.trim(),
      );
      return 1;
    }
  }
  const notes =
    decision.action === "skip" || decision.action === "refuse"
      ? ""
      : notesForRevision(
          git,
          decision.action === "tag-and-release"
            ? decision.commit
            : decision.action === "release-assets-only"
              ? `v${decision.version}`
              : "HEAD",
        );
  print(decision, { notes });

  if (decision.action === "refuse") return 1;
  if (command === "plan") return 0;

  // apply
  if (decision.action === "skip") return 0;
  if (decision.action === "refuse") return 1;
  let saved: Map<string, Buffer> | null = null;
  const noPush = process.env.RILL_NO_PUSH === "1";
  try {
    if (decision.action === "bump-and-open-pr") {
      assertReleaseTreeClean(git, root);
      saved = snapshot(root);
      const changed = setVersion(root, decision.version);
      const lockfile = refreshLockfile(root);
      if (lockfile) changed.push(lockfile);
      // Derived documents that carry the version (the README status marker)
      // are build outputs, so a bump regenerates them into the release commit
      // rather than leaving `bun run check` red until the next manual rebuild.
      changed.push(...regenerateReadmes(root, git));
      if (changed.length === 0) {
        console.error(`FAIL\trelease-apply\t-\tallocated ${decision.version} but no manifest changed`);
        return 1;
      }
      git(["add", ...changed]);
      git(["commit", "-m", `chore(release): v${decision.version}`]);
      // The bump reaches main through a pull request, never a direct push: the
      // repository's own ruleset refuses pushes to the default branch from any
      // actor, so a direct push rejects and leaves the run red with nothing
      // published. The branch is pushed, the pull request is opened, and the
      // tag step belongs to the run that follows the merge.
      //
      // The push comes first because it is the durable half: if opening the
      // pull request then fails (a missing token scope, an API outage), a
      // retry finds the branch already carrying this exact version bump and
      // re-opens the pull request instead of re-deriving the bump. The planner
      // resumes at tagging only once the release commit is in range on the
      // base branch, which cannot be true while the pull request is unmerged.
      const branch = `release/v${decision.version}`;
      let reused = false;
      if (!noPush) {
        reused = remoteBranchMatchesVersion(git, branch, decision.version);
        if (!reused) git(["push", "-u", "origin", `HEAD:refs/heads/${branch}`]);
        // An existing PR for the same head means the previous run pushed the
        // branch but failed before seeing its URL. `gh pr create` would fail
        // with "already exists", leaving the run red despite a valid branch.
        let prUrl: string;
        try {
          prUrl = execFileSync(
            "gh",
            [
              "pr",
              "create",
              "--base",
              "main",
              "--head",
              branch,
              "--title",
              `chore(release): v${decision.version}`,
              "--body",
              RELEASE_PR_BODY,
            ],
            { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
          ).trim();
        } catch (error) {
          // The fallback is only for "a PR for this exact branch already
          // exists". Any other failure — most importantly a denied token
          // scope — must surface the original `gh pr create` error. Looking
          // the branch up here previously replaced that error with "no pull
          // requests found", hiding the real cause of a failed release.
          let existing: string | null = null;
          try {
            existing = execFileSync(
              "gh",
              ["pr", "view", branch, "--json", "url", "--jq", ".url"],
              { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
            ).trim() || null;
          } catch (lookupError) {
            // No PR for this branch: the lookup's "not found" is expected, so
            // the creation error remains the one that reaches the operator.
            const detail = String((lookupError as { stderr?: Buffer | string }).stderr ?? "");
            if (!/no pull requests found|Could not resolve/i.test(detail)) throw lookupError;
          }
          if (existing === null) throw error;
          prUrl = existing;
        }
        // A created pull request remains queued in the API briefly before it is
        // visible to the workflow's next `gh` call. The queueing is GitHub's,
        // so the automation reports the URL and lets the merge trigger the
        // tagging run rather than waiting here.
        console.log(
          `ok\trelease-apply\t-\tversion commit for v${decision.version} is on ${prUrl}${reused ? " (reopened existing release branch)" : ""}`,
        );
      }
      return 0;
    }
    if (decision.action === "tag-and-release") {
      if (tagExists(decision.version)) {
        console.error(`FAIL\trelease-apply\t-\ttag v${decision.version} already exists; refusing to move it`);
        return 1;
      }
      // The tag goes on the commit the plan named: the release commit, which
      // may be an ancestor of HEAD when the bump arrived through a merge whose
      // range has since moved on.
      git(["tag", "-a", `v${decision.version}`, decision.commit, "-m", `v${decision.version}`]);
      if (!noPush) git(["push", "origin", `v${decision.version}`]);
    }
  } catch (error) {
    restore(saved, root);
    // A failed git or gh step must surface the tool's own stderr, not just the
    // command line: the useful part of a rejected push or a denied API call is
    // what the tool said, and `execFileSync` carries it on the error object.
    // The working tree is restored first so a rejected attempt leaves no trace.
    const detail = (error as { stderr?: Buffer | string }).stderr;
    const stderr = detail ? String(detail).trim().split("\n").slice(-3).join("; ") : "";
    console.error(`FAIL\trelease-apply\t-\t${(error as Error).message.split("\n")[0]}${stderr ? `: ${stderr}` : ""}`);
    return 1;
  }
  return 0;
}

if (import.meta.main) process.exit(main());

export { buildInput, commitRange, latestReleaseTag };
