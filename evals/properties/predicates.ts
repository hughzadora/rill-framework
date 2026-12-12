/**
 * The property predicates and their input spaces, shared by the assertion
 * suite and the defect proofs.
 *
 * Issue #55 requires both that real properties are documented in behavioral
 * terms and that a deliberate defect can defeat each of them. A property and
 * its defect must not be two copies of the same logic — one copy drifts and
 * the pair stops proving anything — so both live here: the assertion suite
 * (`properties.test.ts`) and the defect proof (`defects.test.ts`) instantiate
 * the same predicate, over the same generators, against different
 * implementations.
 *
 * The generators matter as much as the predicates. A guard that is never
 * reached makes a property vacuous: generated commit messages must actually
 * include breaking and feature subjects, and generated versions must reach
 * the numeric boundaries where string order diverges from numeric order.
 * Every arbitrary below is used by both suites, so a gap in coverage is a
 * gap in both rather than a detail of one file.
 */
import fc from "fast-check";
import {
  allocate as realAllocate,
  classify as realClassify,
  compareSemVer as realCompare,
  formatSemVer,
  parseSemVer,
  touchesRelease as realTouchesRelease,
  type Commit,
} from "../../scripts/release/version";
import { compileReadme } from "../../packages/rill-compiler/src/compile";
import type { Facts } from "../../packages/rill-compiler/src/facts";
import type { ProjectInput } from "../../packages/rill-compiler/src/types";

/* --- shared input spaces -------------------------------------------- */

export const versionOf = (major: number, minor: number, patch: number) => `${major}.${minor}.${patch}`;
export const RELEASED_PATHS = ["plugins/rill-framework/skills/rill/SKILL.md"] as const;
export const UNRELEASED_PATHS = ["README.md"] as const;
export const releasedCommit: Commit = { message: "fix: x", paths: [...RELEASED_PATHS] };

/** Version components across the ranges where the bump arithmetic differs. */
export const semverParts = () =>
  fc.tuple(
    fc.integer({ min: 0, max: 3 }),
    fc.integer({ min: 0, max: 12 }),
    fc.integer({ min: 0, max: 40 }),
  );

/** Canonical versions, including the pre-1.0 and long PATCH series. */
export const version = () => semverParts().map(([major, minor, patch]) => versionOf(major, minor, patch));

/** A shared major.minor prefix with PATCH varying: the numeric-order domain. */
export const sharedPrefix = () =>
  fc.tuple(
    fc.integer({ min: 0, max: 3 }),
    fc.integer({ min: 0, max: 12 }),
    fc.integer({ min: 0, max: 30 }),
    fc.integer({ min: 0, max: 30 }),
  );

/** Conventional-commit subjects in the shapes git actually reports. */
export const subject = () =>
  fc.constantFrom(
    "fix: repair the renderer",
    "feat: add a docs-index template",
    "feat!: drop the legacy schema",
    "chore: tidy scripts",
    "docs: clarify the review",
    "fix(scope)!: change the marker",
    "feat(release): add a notes template",
    "fix: old behaviour\n\nBREAKING CHANGE: gone",
  );

/** A commit whose paths are drawn from a fixed set, with a real subject. */
export const commit = (paths: readonly string[]) =>
  fc.record({ message: subject(), paths: fc.constant([...paths]) });

/**
 * At least one breaking released commit in every generated range.
 *
 * This generator is used for the classification property. Sampling arbitrary
 * strings instead produced zero breaking commits in 3000 runs and made the
 * guard vacuous; constructing the release paths and breaking subjects here
 * means the invariant is exercised on every run.
 */
export const breakingReleasedCommits = () =>
  fc.array(
    fc.record({
      message: fc.constantFrom(
        "feat!: drop the legacy schema",
        "fix(scope)!: change the marker",
        "fix: old behaviour\n\nBREAKING CHANGE: gone",
      ),
      paths: fc.constant([...RELEASED_PATHS]),
    }),
    { minLength: 1, maxLength: 4 },
  );

/** Commit ranges that reach no released path, whatever their subjects say. */
export const unreleasedCommits = () =>
  fc.array(commit(UNRELEASED_PATHS), { minLength: 1, maxLength: 6 });

const SECTION_TITLES = [
  "Overview",
  "Features",
  "Getting Started",
  "Usage",
  "Development",
  "Project Structure",
  "Contributing",
  "License",
] as const;

/* --- release machine predicates ------------------------------------- */

export type Allocate = typeof realAllocate;
export type Classify = typeof realClassify;
export type TouchesRelease = typeof realTouchesRelease;
export type FormatSemVer = typeof formatSemVer;
export type CompareSemVer = typeof realCompare;

/**
 * A released change must actually allocate.
 *
 * Without this predicate, the two arithmetic properties skip on `!ok`, so an
 * allocator that always refuses passes all of them vacuously. This one has no
 * skip path: it is the positive case those guards depend on.
 */
export const allocationSucceeds =
  (allocate: Allocate) =>
  (previous: string): boolean =>
    allocate(previous, { commits: [releasedCommit], changedPaths: [...RELEASED_PATHS] }).ok;

/** The allocated version is strictly greater than the previous one. */
export const strictlyGreater =
  (allocate: Allocate) =>
  (previous: string): boolean => {
    const result = allocate(previous, { commits: [releasedCommit], changedPaths: [...RELEASED_PATHS] });
    if (!result.ok) return true;
    return realCompare(parseSemVer(result.version)!, parseSemVer(previous)!) > 0;
  };

/** The reported bump kind matches the component that actually moved. */
export const kindMatchesBump =
  (allocate: Allocate) =>
  (previous: string): boolean => {
    const result = allocate(previous, { commits: [releasedCommit], changedPaths: [...RELEASED_PATHS] });
    if (!result.ok) return true;
    const before = parseSemVer(previous)!;
    const after = parseSemVer(result.version)!;
    const moved = before.major !== after.major ? "major" : before.minor !== after.minor ? "minor" : "patch";
    return result.kind === moved;
  };

/** A range reaching no released path never allocates a version. */
export const noReleaseNoAllocate =
  (allocate: Allocate, touchesRelease: TouchesRelease) =>
  (previous: string, commits: readonly Commit[]): boolean => {
    const changedPaths = commits.flatMap((entry) => [...entry.paths]);
    if (touchesRelease(changedPaths)) return true;
    return !allocate(previous, { commits, changedPaths }).ok;
  };

/** A range reaching no released path is not a release. */
export const unreleasedIsNotRelease =
  (touchesRelease: TouchesRelease) =>
  (paths: readonly string[]): boolean =>
    touchesRelease(paths) === false;

/** A released path is a release. */
export const releasedIsRelease =
  (touchesRelease: TouchesRelease) =>
  (paths: readonly string[]): boolean =>
    touchesRelease(paths) === true;

/** A breaking released commit classifies the release as breaking. */
export const breakingIsBreaking =
  (classify: Classify) =>
  (commits: readonly Commit[]): boolean =>
    classify(commits) === "breaking";

/** A range with no released commit is routine, regardless of subjects. */
export const nothingReleasedIsRoutine =
  (classify: Classify, touchesRelease: TouchesRelease) =>
  (commits: readonly Commit[]): boolean => {
    if (commits.some((entry) => touchesRelease(entry.paths))) return true;
    return classify(commits) === "routine";
  };

/** Parsing then formatting a canonical version reproduces it. */
export const roundTrips =
  (format: FormatSemVer) =>
  (major: number, minor: number, patch: number): boolean => {
    const text = versionOf(major, minor, patch);
    return format(parseSemVer(text)!) === text;
  };

/** Comparison is antisymmetric, reflexive and transitive. */
export const totalOrder =
  (compare: CompareSemVer) =>
  (aText: string, bText: string, cText: string): boolean => {
    const a = parseSemVer(aText)!;
    const b = parseSemVer(bText)!;
    const c = parseSemVer(cText)!;
    const sign = (x: Parameters<CompareSemVer>[0], y: Parameters<CompareSemVer>[0]) => Math.sign(compare(x, y));
    return (
      sign(a, b) === -sign(b, a) &&
      sign(a, a) === 0 &&
      (sign(a, b) <= 0 && sign(b, c) <= 0 ? sign(a, c) <= 0 : true)
    );
  };

/**
 * Versions sharing a major.minor prefix order numerically by PATCH.
 *
 * The shared prefix is deliberate: uniform samples almost never distinguish
 * string order from numeric order (probed: a lexicographic comparator
 * survives 100 uniform runs), so the predicate's reachable domain is the
 * shape this repository's long PATCH release line takes. A total-order
 * property alone cannot catch a lexicographic comparator — string order is
 * also a total order — which is why this property is separate.
 */
export const ordersNumericallyWithinAPrefix =
  (compare: CompareSemVer) =>
  (major: number, minor: number, first: number, second: number): boolean => {
    const a = parseSemVer(versionOf(major, minor, first))!;
    const b = parseSemVer(versionOf(major, minor, second))!;
    return a.patch - b.patch < 0 === compare(a, b) < 0;
  };

/* --- compiler rendering --------------------------------------------- */

export function webInput(): fc.Arbitrary<ProjectInput> {
  return fc.record({
    name: fc.string({ minLength: 1, maxLength: 24 }).filter((value) => !/[{}<>]/.test(value)),
    sections: fc.uniqueArray(fc.integer({ min: 0, max: 0x7fffffff }), { minLength: 6, maxLength: 6 }),
  }).map(({ name, sections }) => {
    const [features, gettingStarted, usage, development, projectStructure, contributing] = sections.map((id) => `RILL_SECTION_${id}_END`);
    return {
    schema_version: 2,
    identity: { name, tagline: "Generated project", description: "Property input.", repository: "acme/widgets" },
    commands: { install: ["bun install"] },
    sections: {
      features,
      "getting-started": gettingStarted,
      usage,
      development,
      "project-structure": projectStructure,
      contributing,
      license: { spdx: "MIT", path: "LICENSE" },
    },
    references: {
      "repo-metadata": ".github/repo-metadata.json",
      "package-manifest": "package.json",
      outputs: [{ path: "README.md", template: "readme" }],
    },
  } as ProjectInput;
  });
}

/** The facts a compile needs: version, status markers, and identity. */
export const compilerFacts = (): Facts => ({
  version: "1.4.2",
  maturity: "experimental",
  statusMarkers: ["**Status:** Experimental, version {version}."],
  name: "Widgets",
});

/** Renders are byte-identical for identical inputs. */
export const deterministic =
  (render: typeof compileReadme) =>
  (generated: ProjectInput): boolean =>
    render(generated, compilerFacts()) ===
    render(generated, compilerFacts());

/**
 * No `{name}`-style placeholder survives rendering.
 *
 * The input comes from the property runner's arbitrary rather than from an
 * unseeded sample inside the predicate: the seed reported on failure then
 * reproduces the exact input. A marker is appended to the generated name so
 * a dropped context is distinguishable from coincidental text.
 */
export const substitutesPlaceholders =
  (render: typeof compileReadme) =>
  (generated: ProjectInput): boolean => {
    const input = {
      ...generated,
      identity: { ...generated.identity, name: `${generated.identity.name}-rill-marker` },
    };
    const rendered = render(input, compilerFacts() as Parameters<typeof compileReadme>[1]);
    return !rendered.includes("{name}") && !rendered.includes("{version}") && !rendered.includes("{maturity}");
  };

export const canonicalSectionsCompleteAndOrdered =
  (render: typeof compileReadme) =>
  (generated: ProjectInput): boolean => {
    const readme = render(generated, compilerFacts());
    const headings = [...readme.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
    const expected = [...SECTION_TITLES];
    const { identity, sections } = generated;
    const sectionContents = [identity.description, sections.features, sections["getting-started"], sections.usage,
      sections.development, sections["project-structure"], sections.contributing, `Licensed under <a href="${sections.license.path}">${sections.license.spdx}</a>.`];
    const bodies = readme.split(/^## .+$/m).slice(1);
    const occurrences = (needle: string) => readme.split(needle).length - 1;
    return headings.join("\0") === expected.join("\0") && sectionContents.every((content, index) =>
      bodies[index].includes(content) && occurrences(content) === 1);
  };
