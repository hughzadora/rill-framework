import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import {
  allocate,
  classify,
  compareSemVer,
  formatSemVer,
  touchesRelease,
} from "../../scripts/release/version";
import { compileReadme } from "../../packages/rill-compiler/src/compile";
import {
  allocationSucceeds,
  breakingIsBreaking,
  breakingReleasedCommits,
  commit,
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
    fc.assert(fc.property(version(), allocationSucceeds(allocate)), { numRuns: 200 });
  });

  test("the allocated version is always strictly greater than the previous one", () => {
    fc.assert(fc.property(version(), strictlyGreater(allocate)), { numRuns: 500 });
  });

  test("the bump kind always matches the component that actually moved", () => {
    fc.assert(fc.property(version(), kindMatchesBump(allocate)), { numRuns: 500 });
  });

  test("a range that reaches no released path never allocates a version", () => {
    fc.assert(
      fc.property(version(), fc.array(commit(UNRELEASED_PATHS), { maxLength: 6 }), noReleaseNoAllocate(allocate, touchesRelease)),
      { numRuns: 300 },
    );
  });

  test("classification is monotone: a breaking released commit is never downgraded", () => {
    fc.assert(fc.property(breakingReleasedCommits(), breakingIsBreaking(classify)), { numRuns: 300 });
    expect(covered(breakingReleasedCommits(), (commits) => commits.length > 0, 50)).toBe(50);
  });

  test("a commit list with no released commit is routine regardless of subjects", () => {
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
    fc.assert(fc.property(version(), version(), version(), totalOrder(compareSemVer)), { numRuns: 500 });
  });

  test("versions sharing a prefix order numerically, not lexicographically", () => {
    fc.assert(fc.property(sharedPrefix(), ([major, minor, first, second]) => ordersNumericallyWithinAPrefix(compareSemVer)(major, minor, first, second)), { numRuns: 300 });
  });
});

describe("compiler rendering", () => {
  test("the same input renders byte-identical output every time", () => {
    fc.assert(fc.property(webInput(), deterministic(compileReadme)), { numRuns: 20 });
  });

  test("a generated README has no unsubstituted template variable", () => {
    fc.assert(fc.property(webInput(), substitutesPlaceholders(compileReadme)), { numRuns: 60 });
  });
});
