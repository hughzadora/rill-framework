/**
 * Exhaustive model check of the release planner's decision table.
 *
 * Issue #58 asks for formal methods only where a real invariant justifies them.
 * The release planner qualifies: a retry can land after a crash between any
 * two of three observable steps (version committed, tag created, Release
 * published), and a wrong branch re-publishes a version or rolls the release
 * line back. Ordinary example tests cover the happy paths; this enumerates the
 * *whole* observation space of the pure decision function rather than sampling
 * it, including retry states no hand-written fixture covers. The observable
 * dimensions are enumerated exhaustively over a representative finite domain
 * (four versions, no commits or one routine commit, no changed paths or one
 * released path); the domain is documented in the code below.
 *
 * This is exhaustive state enumeration over that domain, not a proof: the
 * real workflow's I/O, git state, and timing are outside the model, as are
 * versions and commit subjects outside the domain. The planner is pure and
 * total over this space, which is why the enumeration is valid; no TLA+, SMT,
 * proof assistant, or new dependency is needed for a table of this size.
 *
 * The failure model: any run may be retried at any point, `releaseExists` may
 * be unobservable (`null`) on a local run, and HEAD may have moved past the
 * release commit. Assumptions: tags and Releases never disappear once created,
 * `parseSemVer` and `compareSemVer` agree on canonical versions, and a release
 * commit subject is exactly the automation's own format.
 */
import { describe, expect, test } from "bun:test";
import { plan, type PlanInput, type ReleasePlan } from "./plan";
import { compareSemVer, parseSemVer, type Commit } from "./version";

const RELEASED = ["plugins/rill-framework/skills/rill/SKILL.md"];
const commit: Commit = { message: "fix: x", paths: RELEASED };

/** Every version involved in one decision, all canonical. */
const VERSIONS = ["0.1.0", "0.1.1", "0.1.2", "0.2.0"] as const;
const BOOLEANS = [false, true] as const;
const TRISTATE = [false, true, null] as const;

/** The observable tag and Release state a version can be in. */
type Observations = { tag: boolean; release: boolean | null };

/** One complete assignment of the planner's observable state. */
type Case = {
  previous: (typeof VERSIONS)[number] | null;
  canonical: (typeof VERSIONS)[number];
  headVersion: (typeof VERSIONS)[number] | null;
  releaseCommit: string | null;
  releaseCommitVersion: (typeof VERSIONS)[number] | null;
  commitsSinceTag: readonly Commit[];
  changedPaths: readonly string[];
  tags: Record<(typeof VERSIONS)[number], boolean>;
  releases: Record<(typeof VERSIONS)[number], boolean | null>;
};

/** All observation triples for the versions in the model. */
function observations(): Observations[] {
  return BOOLEANS.flatMap((tag) => TRISTATE.map((release) => ({ tag, release })));
}

/** Every consistent state, finite and small enough to enumerate at test time. */
function allCases(): Case[] {
  const result: Case[] = [];
  for (const previous of [null, ...VERSIONS]) {
    for (const canonical of VERSIONS) {
      for (const headVersion of [null, ...VERSIONS]) {
        for (const releaseCommitVersion of [null, ...VERSIONS]) {
          for (const releaseCommit of [null, "release-sha"]) {
            for (const commitsSinceTag of [[], [commit]] as const) {
              for (const changedPaths of [[], RELEASED] as const) {
                // The observed state of every version the planner may look up.
                for (const previousState of observations()) {
                  for (const canonicalState of observations()) {
                    for (const allocatedState of observations()) {
                      const tags = Object.fromEntries(VERSIONS.map((v) => [v, false])) as Record<
                        (typeof VERSIONS)[number],
                        boolean
                      >;
                      const releases = Object.fromEntries(VERSIONS.map((v) => [v, null])) as Record<
                        (typeof VERSIONS)[number],
                        boolean | null
                      >;
                      const assign = (version: (typeof VERSIONS)[number] | null, state: Observations) => {
                        if (version === null) return;
                        tags[version] = state.tag;
                        releases[version] = state.release;
                      };
                      assign(previous, previousState);
                      assign(canonical, canonicalState);
                      // A tag/Release for the version a bump may allocate is
                      // possible even when no caller names it: that is the
                      // "latest tag exists but points somewhere unexpected"
                      // state the planner must refuse, so it is enumerated.
                      assign("0.1.1", allocatedState);
                      result.push({
                        previous,
                        canonical,
                        headVersion,
                        releaseCommit,
                        releaseCommitVersion,
                        commitsSinceTag: [...commitsSinceTag],
                        changedPaths: [...changedPaths],
                        tags,
                        releases,
                      });
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
  return result;
}

function run(state: Case): ReleasePlan {
  const input: PlanInput = {
    previousVersion: state.previous,
    canonicalVersion: state.canonical,
    headCommit: "head-sha",
    headSubject:
      state.headVersion === null ? "fix: x" : `chore(release): v${state.headVersion}`,
    canonicalReleaseCommit:
      state.releaseCommit === null
        ? null
        : `chore(release): v${state.releaseCommitVersion ?? state.canonical}`,
    commits: [...state.commitsSinceTag],
    changedPaths: [...state.changedPaths],
    tagExists: (version) => state.tags[version as keyof typeof state.tags] ?? false,
    releaseExists: (version) => state.releases[version as keyof typeof state.releases] ?? null,
  };
  return plan(input);
}

/** Compare version strings with the planner's own numeric comparison. */
function older(left: string, right: string): boolean {
  return compareSemVer(parseSemVer(left)!, parseSemVer(right)!) < 0;
}

const describeCase = (state: Case) =>
  JSON.stringify({
    previous: state.previous,
    canonical: state.canonical,
    head: state.headVersion,
    releaseCommit: state.releaseCommit,
    releaseCommitVersion: state.releaseCommitVersion,
    commits: state.commitsSinceTag.length,
    paths: state.changedPaths.length,
    tags: state.tags,
    releases: state.releases,
  });

describe("exhaustive release planner observations", () => {
  const cases = allCases();

  test("the model actually enumerates the observation space", () => {
    // A degenerate generator would make the invariants below vacuous. The
    // count is a structural assertion about the model, not a fixture count.
    expect(cases.length).toBeGreaterThan(100_000);
    const actions = new Set(cases.map((state) => run(state).action));
    expect([...actions].sort()).toEqual([
      "bump-and-open-pr",
      "refuse",
      "release-assets-only",
      "skip",
      "tag-and-release",
    ]);
  });

  test("every action that names a version names one the inputs support", () => {
    for (const state of cases) {
      const result = run(state);
      if (!("version" in result)) continue;
      // Resume actions must name a version the caller actually observed;
      // only an allocation may name a fresh successor. This is falsifiable
      // (a resume inventing a version fails) without depending on the finite
      // sample of version strings used to build the state grid.
      const observable = [
        state.canonical,
        state.previous,
        state.headVersion,
        state.releaseCommitVersion,
      ].filter((value): value is string => value !== null);
      const tagged = Object.entries(state.tags)
        .filter(([, present]) => present)
        .map(([version]) => version);
      const known = new Set([...observable, ...tagged]);
      const isResume = result.action === "tag-and-release" || result.action === "release-assets-only";
      expect(!isResume || known.has(result.version), `${describeCase(state)} gave ${result.version}`).toBe(true);
    }
  });

  test("the planner never proposes a version older than the latest tag", () => {
    for (const state of cases) {
      const result = run(state);
      if (!("version" in result) || result.action === "refuse") continue;
      if (state.previous === null) continue;
      expect(older(result.version, state.previous), describeCase(state)).toBe(false);
    }
  });

  test("an unknown Release state never produces a publication-only action", () => {
    for (const state of cases) {
      const result = run(state);
      if (result.action !== "release-assets-only") continue;
      const version = result.version as keyof typeof state.releases;
      // The only action that publishes assets from a `null` observation would
      // turn "cannot observe" into "missing", which the planner forbids.
      expect(state.releases[version], describeCase(state)).toBe(false);
    }
  });

  test("a tagged and released version is never re-tagged or re-published", () => {
    for (const state of cases) {
      const result = run(state);
      if (!("version" in result)) continue;
      const version = result.version as keyof typeof state.releases;
      const tagged = state.tags[version];
      const released = state.releases[version] === true;
      if (tagged && released) {
        expect(["skip", "refuse"].includes(result.action), describeCase(state)).toBe(true);
      }
    }
  });

  test("no action publishes a version whose tag is missing unless it is a resume", () => {
    for (const state of cases) {
      const result = run(state);
      if (result.action !== "tag-and-release") continue;
      // Tagging is a resume only: the version must be committed as the
      // canonical version or named by a release commit at HEAD/in range.
      const version = result.version;
      expect(
        state.canonical === version || state.headVersion === version || state.releaseCommitVersion === version,
        describeCase(state),
      ).toBe(true);
    }
  });
});
