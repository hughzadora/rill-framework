/**
 * Decide what the post-merge release run should do.
 *
 * This is the pure heart of the release workflow. It reads the repository's
 * observable state — the latest tag, the committed version, the head commit,
 * the range's commits and paths, and whether a tag or GitHub Release already
 * exists — and returns exactly one action. The workflow performs the action;
 * every decision that could loop, duplicate, or overwrite is made here and
 * tested here.
 *
 * ## Why the head-commit check comes first
 *
 * The run that allocates a version commits the bumped manifests to `main`,
 * which triggers another run. If that second run allocated again it would
 * release forever. It does not, because the head commit is the release commit
 * it just made: the run resumes or skips instead of bumping.
 *
 * ## Retry and failure paths
 *
 * A release is three observable states: version written and committed, tag
 * created, GitHub Release published. A run can die between any two. Because
 * the action is derived from what already exists, a retry finishes the missing
 * step and never repeats a completed one:
 *
 *  - commit only      → `tag-and-release` (tag the exact commit, publish)
 *  - commit and tag   → `release-assets-only` (publish the tag's assets)
 *  - all three        → `skip`
 */
import { allocate, type Commit } from "./version";

export type ReleasePlan =
  | { action: "skip"; reason: string }
  | { action: "refuse"; reason: string }
  | { action: "bump-and-release"; version: string; reason: string }
  | { action: "tag-and-release"; version: string; reason: string }
  | { action: "release-assets-only"; version: string; reason: string };

export type PlanInput = {
  /** Version of the latest release tag, or null when nothing has been released. */
  previousVersion: string | null;
  /** The version committed in `plugin.json` at the head being released. */
  canonicalVersion: string;
  /** The head commit's subject line. */
  headSubject: string;
  /** Commits since the latest tag (the whole history when bootstrapping). */
  commits: readonly Commit[];
  /** Every path changed since the latest tag. */
  changedPaths: readonly string[];
  tagExists: (version: string) => boolean;
  releaseExists: (version: string) => boolean;
};

/** The subject the automation writes for the commit that carries a version. */
const RELEASE_SUBJECT = /^chore\(release\): v(\d+\.\d+\.\d+)$/;

/** The version named by a release commit's subject, or null for any other commit. */
export function releaseCommitVersion(subject: string): string | null {
  return RELEASE_SUBJECT.exec(subject.trim())?.[1] ?? null;
}

export function plan(input: PlanInput): ReleasePlan {
  const headVersion = releaseCommitVersion(input.headSubject);

  // The head is a release commit this automation already made.
  if (headVersion !== null) {
    if (input.canonicalVersion !== headVersion) {
      return {
        action: "refuse",
        reason: `head is a release commit for ${headVersion} but plugin.json says ${input.canonicalVersion}; the tree is inconsistent`,
      };
    }
    if (!input.tagExists(headVersion)) {
      return {
        action: "tag-and-release",
        version: headVersion,
        reason: `resume: tag v${headVersion} is missing for the release commit at head`,
      };
    }
    if (!input.releaseExists(headVersion)) {
      return {
        action: "release-assets-only",
        version: headVersion,
        reason: `resume: GitHub Release for v${headVersion} is missing though its tag exists`,
      };
    }
    return { action: "skip", reason: `v${headVersion} is already tagged and released` };
  }

  // Nothing released yet: the first release takes the committed version as-is.
  if (input.previousVersion === null) {
    if (input.tagExists(input.canonicalVersion)) {
      return { action: "skip", reason: `v${input.canonicalVersion} is already tagged` };
    }
    if (input.releaseExists(input.canonicalVersion)) {
      return {
        action: "refuse",
        reason: `GitHub Release v${input.canonicalVersion} exists but no release tag does; the release state is inconsistent`,
      };
    }
    return {
      action: "bump-and-release",
      version: input.canonicalVersion,
      reason: `bootstrap: first release uses the committed version ${input.canonicalVersion}`,
    };
  }

  // A committed version that is not the latest release means a human edited it.
  // Versions are allocated by automation, so refuse rather than guess.
  if (input.canonicalVersion !== input.previousVersion) {
    return {
      action: "refuse",
      reason: `plugin.json says ${input.canonicalVersion} but the latest release is ${input.previousVersion}; versions are allocated by the release automation, not edited by hand`,
    };
  }

  const allocation = allocate(input.previousVersion, {
    commits: input.commits,
    changedPaths: input.changedPaths,
  });
  if (!allocation.ok) {
    if (allocation.skipped) return { action: "skip", reason: allocation.reason };
    return { action: "refuse", reason: allocation.reason };
  }
  // A tag for the version we are about to allocate means the release state is
  // not what the latest tag suggests. Refuse before committing rather than
  // write a version whose tag already points somewhere else.
  if (input.tagExists(allocation.version)) {
    return {
      action: "refuse",
      reason: `tag v${allocation.version} already exists but the latest release is ${input.previousVersion}; refusing to allocate a version that is already tagged`,
    };
  }
  return { action: "bump-and-release", version: allocation.version, reason: allocation.reason };
}