import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import {
  allocate as realAllocate,
  classify as realClassify,
  compareSemVer as realCompare,
  formatSemVer,
  touchesRelease as realTouchesRelease,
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
  RELEASED_PATHS,
  roundTrips,
  semverParts,
  sharedPrefix,
  strictlyGreater,
  substitutesPlaceholders,
  totalOrder,
  UNRELEASED_PATHS,
  unreleasedCommits,
  unreleasedIsNotRelease,
  version,
  versionOf,
  webInput,
  type Allocate,
  type Classify,
  type CompareSemVer,
  type FormatSemVer,
  type TouchesRelease,
} from "./predicates";

function counterexample(check: () => void): string | undefined {
  try {
    check();
    return undefined;
  } catch (error) {
    return (error as Error).message;
  }
}

function rejects(message: string | undefined, what: string): void {
  expect(message !== undefined && message.includes("Counterexample"), `${what}: ${String(message)}`).toBe(true);
}

const allocateAlwaysRefusing: Allocate = (previous) => ({
  ok: false,
  reason: `deliberate defect: refuse to allocate over ${previous}`,
});

const allocateReusingPrevious: Allocate = (previous: string): ReturnType<Allocate> => ({
  ok: true,
  version: previous,
  kind: "patch",
  classification: "routine",
  reason: "deliberate defect: reuse the previous version",
});

const allocateMislabelled: Allocate = (previous: string): ReturnType<Allocate> => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(previous)!;
  return {
    ok: true,
    version: versionOf(+m[1], +m[2], +m[3] + 1),
    kind: "major",
    classification: "routine",
    reason: "deliberate defect: label a routine bump as major",
  };
};

const allocateAlwaysReleasing: Allocate = (previous: string): ReturnType<Allocate> => {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(previous)!;
  return {
    ok: true,
    version: versionOf(+m[1], +m[2], +m[3] + 1),
    kind: "patch",
    classification: "routine",
    reason: "deliberate defect: release a documentation-only change",
  };
};

const touchesReleaseAlwaysTrue: TouchesRelease = () => true;

const classifyAlwaysRoutine: Classify = () => "routine";

const classifyAlwaysBreaking: Classify = () => "breaking";

const formatDroppingPatch: FormatSemVer = (parts) => versionOf(parts.major, parts.minor, 0).split(".").slice(0, 2).join(".");

const compareByString: CompareSemVer = (a, b) => {
  const left = formatSemVer(a);
  const right = formatSemVer(b);
  return left < right ? -1 : left > right ? 1 : 0;
};

const renderWithPerCallValue: typeof compileReadme = (() => {
  let calls = 0;
  return (input, facts) => `${compileReadme(input, facts)}\n<!-- render number ${++calls} -->`;
})();

const renderDroppingContext: typeof compileReadme = (input, facts) =>
  `${compileReadme(input, facts)}\n{name} {version} {maturity}`;

describe("each property rejects its deliberate defect", () => {
  test("the positive allocation property rejects an allocator that always refuses", () => {
    rejects(
      counterexample(() => fc.assert(fc.property(version(), allocationSucceeds(allocateAlwaysRefusing)), { numRuns: 20, seed: 7 })),
      "allocate refused every released change",
    );
  });

  test("the strictly-greater property rejects an allocation that reuses the previous version", () => {
    rejects(
      counterexample(() => fc.assert(fc.property(version(), strictlyGreater(allocateReusingPrevious)), { numRuns: 50, seed: 7 })),
      "allocate returned the previous version",
    );
  });

  test("the bump-kind property rejects a mislabelled allocation", () => {
    rejects(
      counterexample(() => fc.assert(fc.property(version(), kindMatchesBump(allocateMislabelled)), { numRuns: 50, seed: 11 })),
      "allocate labelled a routine bump as major",
    );
  });

  test("the no-release property rejects an allocation from a documentation-only change", () => {
    rejects(
      counterexample(() => {
        fc.assert(
          fc.property(version(), fc.array(commit(UNRELEASED_PATHS), { maxLength: 6 }), noReleaseNoAllocate(allocateAlwaysReleasing, realTouchesRelease)),
          { numRuns: 50, seed: 3 },
        );
      }),
      "allocate released a change touching no released path",
    );
  });

  test("the unreleased-path property rejects a documentary merge reaching a consumer", () => {
    rejects(
      counterexample(() =>
        fc.assert(fc.property(fc.constant([...UNRELEASED_PATHS]), unreleasedIsNotRelease(touchesReleaseAlwaysTrue)), { numRuns: 50, seed: 3 }),
      ),
      "touchesRelease reported an unreleased path as released",
    );
  });

  test("the released-path property rejects a released path being ignored", () => {
    const touchesReleaseAlwaysFalse: TouchesRelease = () => false;
    rejects(
      counterexample(() =>
        fc.assert(fc.property(fc.constant([...RELEASED_PATHS]), releasedIsRelease(touchesReleaseAlwaysFalse)), { numRuns: 50, seed: 9 }),
      ),
      "touchesRelease reported a released path as unreleased",
    );
  });

  test("the classification property rejects a downgraded breaking commit", () => {
    rejects(
      counterexample(() => fc.assert(fc.property(breakingReleasedCommits(), breakingIsBreaking(classifyAlwaysRoutine)), { numRuns: 50, seed: 5 })),
      "classify downgraded a breaking commit to routine",
    );
  });

  test("the routine-when-nothing-released property rejects a phantom release", () => {
    rejects(
      counterexample(() =>
        fc.assert(fc.property(unreleasedCommits(), nothingReleasedIsRoutine(classifyAlwaysBreaking, realTouchesRelease)), { numRuns: 50, seed: 41 }),
      ),
      "classify forced a bump on an unreleased range",
    );
  });

  test("the round-trip property rejects a lossy formatter", () => {
    rejects(
      counterexample(() => fc.assert(fc.property(semverParts(), (parts) => roundTrips(formatDroppingPatch)(...parts)), { numRuns: 100, seed: 13 })),
      "formatSemVer dropped the PATCH component",
    );
  });

  test("the total-order property rejects a non-transitive comparator", () => {
    const compareNeverEqual: CompareSemVer = (a, b) => (a.major === b.major && a.minor === b.minor && a.patch === b.patch ? 1 : 0);
    rejects(
      counterexample(() => fc.assert(fc.property(version(), version(), version(), totalOrder(compareNeverEqual)), { numRuns: 100, seed: 19 })),
      "compareSemVer was not reflexive",
    );
  });

  test("the ordering property rejects a lexicographic comparator", () => {
    rejects(
      counterexample(() =>
        fc.assert(
          fc.property(sharedPrefix(), ([major, minor, first, second]) => ordersNumericallyWithinAPrefix(compareByString)(major, minor, first, second)),
          { numRuns: 100, seed: 17 },
        ),
      ),
      "compareSemVer compared formatted strings",
    );
  });

  test("the determinism property rejects a renderer that emits a per-call value", () => {
    rejects(
      counterexample(() => fc.assert(fc.property(webInput(), deterministic(renderWithPerCallValue)), { numRuns: 5, seed: 23 })),
      "compileReadme emitted a value that changes between renders",
    );
  });

  test("the placeholder property rejects a renderer that drops the context", () => {
    rejects(
      counterexample(() => fc.assert(fc.property(webInput(), substitutesPlaceholders(renderDroppingContext)), { numRuns: 5, seed: 29 })),
      "compileReadme left a placeholder unsubstituted",
    );
  });

  test("every predicate still accepts the real implementation", () => {
    fc.assert(fc.property(version(), allocationSucceeds(realAllocate)), { numRuns: 100 });
    fc.assert(fc.property(version(), strictlyGreater(realAllocate)), { numRuns: 100 });
    fc.assert(fc.property(version(), kindMatchesBump(realAllocate)), { numRuns: 100 });
    fc.assert(
      fc.property(version(), fc.array(commit(UNRELEASED_PATHS), { maxLength: 6 }), noReleaseNoAllocate(realAllocate, realTouchesRelease)),
      { numRuns: 100 },
    );
    fc.assert(fc.property(fc.constant([...RELEASED_PATHS]), releasedIsRelease(realTouchesRelease)), { numRuns: 20 });
    fc.assert(fc.property(fc.constant([...UNRELEASED_PATHS]), unreleasedIsNotRelease(realTouchesRelease)), { numRuns: 20 });
    fc.assert(fc.property(breakingReleasedCommits(), breakingIsBreaking(realClassify)), { numRuns: 50 });
    fc.assert(fc.property(unreleasedCommits(), nothingReleasedIsRoutine(realClassify, realTouchesRelease)), { numRuns: 50 });
    fc.assert(fc.property(semverParts(), (parts) => roundTrips(formatSemVer)(...parts)), { numRuns: 100 });
    fc.assert(fc.property(version(), version(), version(), totalOrder(realCompare)), { numRuns: 100 });
    fc.assert(
      fc.property(sharedPrefix(), ([major, minor, first, second]) => ordersNumericallyWithinAPrefix(realCompare)(major, minor, first, second)),
      { numRuns: 100 },
    );
    fc.assert(fc.property(webInput(), deterministic(compileReadme)), { numRuns: 20 });
    fc.assert(fc.property(webInput(), substitutesPlaceholders(compileReadme)), { numRuns: 60 });
  });
});
