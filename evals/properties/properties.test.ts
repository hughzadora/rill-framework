/**
 * Property-based tests for the release version machine and the compiler.
 *
 * Issue #55 asked for risk-targeted property coverage, not arbitrary test
 * counts. Two pure modules take generated inputs whose failure modes are
 * expensive: the release allocator decides the single published SemVer line
 * (a wrong allocation either re-publishes a version or rolls the line back),
 * and the compiler renders every consumer README from an input document.
 * Both are pure — no clock, no network, no randomness — so a generated input
 * is a complete description of a real state.
 *
 * Every assertion below instantiates a predicate from `predicates.ts` over a
 * generator from that same module. `defects.test.ts` instantiates exactly the
 * same pair against deliberately broken implementations, so neither file can
 * drift into a separate definition of what a property means. A coverage
 * assertion counts the runs where each guard was actually exercised: a
 * property whose guard never fires is vacuous and fails here.
 *
 * Run them: `bun test evals/properties/properties.test.ts`
 * Reproduce a failure: the runner prints the seed and path; `--seed <n>`
 * replays it.
 */
import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import {
  allocate,
  classify,
  compareSemVer,
  formatSemVer,
  touchesRelease,
} from "../../scripts/release/version";
import { compileReadme, compileDocsIndex } from "../../packages/rill-compiler/src/compile";
import {
  allocationSucceeds,
  breakingIsBreaking,
  breakingReleasedCommits,
  commit,
  documents,
  documentsCompleteAndOrdered,
  deterministic,
  kindMatchesBump,
  noReleaseNoAllocate,
  nothingReleasedIsRoutine,
  ordersNumericallyWithinAPrefix,
  releasedIsRelease,
  roundTrips,
  sharedPrefix,
  strictlyGreater,
  substitutesPlaceholders,
  totalOrder,
  UNRELEASED_PATHS,
  unreleasedCommits,
  unreleasedIsNotRelease,
  version,
  webInput,
  semverParts,
  RELEASED_PATHS,
} from "./predicates";

/** Count property runs where a guard condition was actually reached. */
function covered<T>(arbitrary: fc.Arbitrary<T>, predicate: (value: T) => boolean, numRuns: number): number {
  let hits = 0;
  fc.assert(
    fc.property(arbitrary, (value) => {
      if (predicate(value)) hits++;
      return true;
    }),
    { numRuns },
  );
  return hits;
}

describe("release allocation", () => {
  test("a released change always allocates a version", () => {
    // The arithmetic properties below skip on `!ok`. This one does not, so
    // an allocator that always refuses cannot pass the suite.
    fc.assert(fc.property(version(), allocationSucceeds(allocate)), { numRuns: 200 });
  });

  test("the allocated version is always strictly greater than the previous one", () => {
    // A result equal to or below `previous` would re-publish an existing
    // version or roll the release line backwards.
    fc.assert(fc.property(version(), strictlyGreater(allocate)), { numRuns: 500 });
  });

  test("the bump kind always matches the component that actually moved", () => {
    // `kind` is what the release notes and tag describe. A `patch` label on a
    // MINOR-bumping allocation publishes the wrong release kind.
    fc.assert(fc.property(version(), kindMatchesBump(allocate)), { numRuns: 500 });
  });

  test("a range that reaches no released path never allocates a version", () => {
    // The most expensive wrong outcome: a documentation merge manufacturing
    // a release nobody receives.
    fc.assert(
      fc.property(version(), fc.array(commit(UNRELEASED_PATHS), { maxLength: 6 }), noReleaseNoAllocate(allocate, touchesRelease)),
      { numRuns: 300 },
    );
  });

  test("classification is monotone: a breaking released commit is never downgraded", () => {
    // The generator constructs a breaking subject on a released path in
    // every run. Counting the guard makes a vacuous pass impossible.
    fc.assert(fc.property(breakingReleasedCommits(), breakingIsBreaking(classify)), { numRuns: 300 });
    expect(covered(breakingReleasedCommits(), (commits) => commits.length > 0, 50)).toBe(50);
  });

  test("a commit list with no released commit is routine regardless of subjects", () => {
    // A `feat!` that touches only unreleased paths must not force a bump. The
    // generated subjects include breaking changes, so this checks the path
    // guard rather than an absence of interesting commits.
    fc.assert(fc.property(unreleasedCommits(), nothingReleasedIsRoutine(classify, touchesRelease)), { numRuns: 300 });
    expect(covered(unreleasedCommits(), (commits) => commits.some((entry) => entry.message.includes("feat!") || entry.message.includes("BREAKING CHANGE")), 300)).toBeGreaterThan(0);
  });

  test("released paths are classified as releases and unreleased paths are not", () => {
    fc.assert(fc.property(fc.constant([...RELEASED_PATHS]), releasedIsRelease(touchesRelease)), { numRuns: 20 });
    fc.assert(fc.property(fc.constant([...UNRELEASED_PATHS]), unreleasedIsNotRelease(touchesRelease)), { numRuns: 20 });
  });
});

describe("version parsing and comparison", () => {
  test("parsing then formatting a version reproduces it exactly (round trip)", () => {
    fc.assert(fc.property(semverParts(), (parts) => roundTrips(formatSemVer)(...parts)), { numRuns: 500 });
  });

  test("comparison is a total order: antisymmetric, reflexive and transitive", () => {
    // A lexicographic comparator is also a total order, so this property
    // alone is insufficient; the numeric-order property below is the one
    // that detects that defect.
    fc.assert(fc.property(version(), version(), version(), totalOrder(compareSemVer)), { numRuns: 500 });
  });

  test("versions sharing a prefix order numerically, not lexicographically", () => {
    // PATCH 10 vs 2 is where string order and numeric order diverge. The
    // generator makes that comparison reachable rather than rare.
    fc.assert(fc.property(sharedPrefix(), ([major, minor, first, second]) => ordersNumericallyWithinAPrefix(compareSemVer)(major, minor, first, second)), { numRuns: 300 });
  });
});

describe("compiler rendering", () => {
  test("the same input renders byte-identical output every time", () => {
    // Determinism is the compiler's core contract: a consumer's drift check
    // compares bytes. Two renders disagreeing means a false "stale" report.
    fc.assert(fc.property(webInput(), deterministic(compileReadme)), { numRuns: 20 });
  });

  test("a generated README has no unsubstituted template variable", () => {
    // The generated input is fed to the property directly, so the reported
    // counterexample reproduces with the same seed.
    fc.assert(fc.property(webInput(), substitutesPlaceholders(compileReadme)), { numRuns: 60 });
  });

  test("a docs index lists every declared document, in order, exactly once", () => {
    fc.assert(fc.property(documents(), documentsCompleteAndOrdered(compileDocsIndex)), { numRuns: 100 });
  });
});
