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
 * created, GitHub Release published. A run can die between any two, and more
 * commits can land before the retry. Because the action is derived from what
 * already exists, a retry finishes the missing step and never repeats a
 * completed one:
 *
 *  - version committed at head, no tag       → `tag-and-release`
 *  - version committed, tag missing, HEAD moved on → `tag-and-release` at the
 *    release commit (found by its subject), not at the newer HEAD
 *  - tag exists, GitHub Release missing      → `release-assets-only`
 *  - all three                               → `skip`
 *
 * The newest tag is published before a new version is allocated, so a tag that
 * never got its release is finished rather than abandoned by a later bump.
 *
 * ## Unknown release state
 *
 * GitHub Release existence is only observable with an API token. `plan` takes a
 * tri-state: `true`/`false` when the caller knows, `null` when it does not
 * (local runs). Unknown never turns into "missing" — a local run must not
 * pretend a published release is absent.
 */
import { allocate, compareSemVer, parseSemVer, type Commit } from "./version";

export type ReleasePlan =
  | { action: "skip"; reason: string }
  | { action: "refuse"; reason: string }
  | { action: "bump-and-open-pr"; version: string; reason: string }
  | { action: "tag-and-release"; version: string; commit: string; reason: string }
  | { action: "release-assets-only"; version: string; reason: string };

export type PlanInput = {
  /** Version of the latest release tag, or null when nothing has been released. */
  previousVersion: string | null;
  /** The version committed in `plugin.json` at the head being released. */
  canonicalVersion: string;
  /** The commit being released when a tag must be created. */
  headCommit: string;
  /** The head commit's subject line. */
  headSubject: string;
  /**
   * The SHA of the *oldest* commit in range whose subject is `chore(release):
   * v<canonical version>`, or null. Its presence is what distinguishes a release
   * the automation started from a hand-edited version. The oldest matters: a
   * release delivered through a pull request arrives as a merge commit whose
   * range may contain later commits, so the bump itself — not the merge that
   * carried it — is what must be tagged.
   */
  canonicalReleaseCommit: string | null;
  /** Commits since the latest tag (the whole history when bootstrapping). */
  commits: readonly Commit[];
  /** Every path changed since the latest tag, as the range's net diff reports. */
  changedPaths: readonly string[];
  tagExists: (version: string) => boolean;
  /** Whether a GitHub Release exists; null when the caller cannot observe it. */
  releaseExists: (version: string) => boolean | null;
};

/** The subject the automation writes for the commit that carries a version. */
const RELEASE_SUBJECT = /^chore\(release\): v(\d+\.\d+\.\d+)$/;

/** The version named by a release commit's subject, or null for any other commit. */
export function releaseCommitVersion(subject: string): string | null {
  return RELEASE_SUBJECT.exec(subject.trim())?.[1] ?? null;
}

function isNewer(candidate: string, than: string): boolean {
  const a = parseSemVer(candidate);
  const b = parseSemVer(than);
  return a !== null && b !== null && compareSemVer(a, b) > 0;
}

export function plan(input: PlanInput): ReleasePlan {
  const headVersion = releaseCommitVersion(input.headSubject);

  // A malformed previous tag is not a version this tool can compare or bump
  // from. Fail closed before any branch can treat it as absent or older.
  if (input.previousVersion !== null && parseSemVer(input.previousVersion) === null) {
    return {
      action: "refuse",
      reason: `latest release ${input.previousVersion} is not MAJOR.MINOR.PATCH; refusing to allocate over an unrecognised release`,
    };
  }

  // The head is a release commit this automation already made.
  if (headVersion !== null) {
    if (input.canonicalVersion !== headVersion) {
      return {
        action: "refuse",
        reason: `head is a release commit for ${headVersion} but plugin.json says ${input.canonicalVersion}; the tree is inconsistent`,
      };
    }
    // A release commit older than the latest tag is a rollback: tagging it
    // would move the published line backwards. Refuse rather than guess. An
    // equal version is not a rollback — it is the release this run just made,
    // or is resuming — so it falls through to the tag/release checks below.
    if (
      input.previousVersion !== null &&
      (() => {
        // Compare the original decimal strings with BigInt: parseSemVer uses
        // Number(), which rounds distinct values above 2^53 into equality.
        const parts = (value: string) => value.split(".").map((part) => BigInt(part));
        const [headMajor, headMinor, headPatch] = parts(headVersion);
        const [prevMajor, prevMinor, prevPatch] = parts(input.previousVersion!);
        const key = (a: bigint, b: bigint, c: bigint) => a * 1000000000000n * 1000000000000n + b * 1000000000000n + c;
        return key(headMajor, headMinor, headPatch) < key(prevMajor, prevMinor, prevPatch);
      })()
    ) {
      return {
        action: "refuse",
        reason: `release commit at head names ${headVersion}, which is older than the latest release ${input.previousVersion}; publishing it would roll the release line back`,
      };
    }
    if (!input.tagExists(headVersion)) {
      return {
        action: "tag-and-release",
        version: headVersion,
        commit: input.headCommit,
        reason: `resume: tag v${headVersion} is missing for the release commit at head`,
      };
    }
    const released = input.releaseExists(headVersion);
    if (released === false) {
      return {
        action: "release-assets-only",
        version: headVersion,
        reason: `resume: GitHub Release for v${headVersion} is missing though its tag exists`,
      };
    }
    if (released === true) {
      return { action: "skip", reason: `v${headVersion} is already tagged and released` };
    }
    return {
      action: "skip",
      reason: `v${headVersion} is tagged; release state is unknown without an API token, so a local run has nothing to publish`,
    };
  }

  // Nothing released yet: the first release takes the committed version as-is.
  // No manifest needs to change — the version is already in the tree — so the
  // bootstrap release is a tag and a publication, not a bump.
  if (input.previousVersion === null) {
    if (input.tagExists(input.canonicalVersion)) {
      return { action: "skip", reason: `v${input.canonicalVersion} is already tagged` };
    }
    if (input.releaseExists(input.canonicalVersion) === true) {
      return {
        action: "refuse",
        reason: `GitHub Release v${input.canonicalVersion} exists but no release tag does; the release state is inconsistent`,
      };
    }
    return {
      action: "tag-and-release",
      version: input.canonicalVersion,
      commit: input.headCommit,
      reason: `bootstrap: first release tags the committed version ${input.canonicalVersion}; no version commit is needed`,
    };
  }

  // The newest tag must have its release before a newer version may be
  // allocated; otherwise the bump would abandon a tagged, unpublished release.
  // A tag whose name is not a version cannot be a release this tool made, so
  // it is left for the allocation below to refuse.
  if (parseSemVer(input.previousVersion) !== null && input.releaseExists(input.previousVersion) === false) {
    return {
      action: "release-assets-only",
      version: input.previousVersion,
      reason: `resume: v${input.previousVersion} is tagged but its GitHub Release is missing; publishing it before allocating a new version`,
    };
  }

  // A committed version that is not the latest release was either allocated by
  // this automation (and interrupted before tagging) or edited by hand. Only
  // the automation's own release commit proves the former — and only a version
  // newer than the latest release may be resumed; anything else would roll the
  // release line back.
  if (input.canonicalVersion !== input.previousVersion) {
    if (
      isNewer(input.canonicalVersion, input.previousVersion) &&
      !input.tagExists(input.canonicalVersion) &&
      input.canonicalReleaseCommit !== null
    ) {
      return {
        action: "tag-and-release",
        version: input.canonicalVersion,
        commit: input.canonicalReleaseCommit,
        reason: `resume: the release commit for v${input.canonicalVersion} reached main but its tag is missing`,
      };
    }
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
  if (input.releaseExists(allocation.version) === true) {
    return {
      action: "refuse",
      reason: `GitHub Release v${allocation.version} already exists without a tag; refusing to allocate a version that is already published`,
    };
  }
  return { action: "bump-and-open-pr", version: allocation.version, reason: allocation.reason };
}
