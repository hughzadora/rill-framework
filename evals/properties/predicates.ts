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
import type { ProjectInput } from "../../packages/rill-compiler/src/types";

export const versionOf = (major: number, minor: number, patch: number) => `${major}.${minor}.${patch}`;
export const RELEASED_PATHS = ["skills/rill/SKILL.md"] as const;
export const UNRELEASED_PATHS = ["README.md"] as const;
export const releasedCommit: Commit = { message: "fix: x", paths: [...RELEASED_PATHS] };

export const semverParts = () =>
  fc.tuple(
    fc.integer({ min: 0, max: 3 }),
    fc.integer({ min: 0, max: 12 }),
    fc.integer({ min: 0, max: 40 }),
  );

export const version = () => semverParts().map(([major, minor, patch]) => versionOf(major, minor, patch));

export const sharedPrefix = () =>
  fc.tuple(
    fc.integer({ min: 0, max: 3 }),
    fc.integer({ min: 0, max: 12 }),
    fc.integer({ min: 0, max: 30 }),
    fc.integer({ min: 0, max: 30 }),
  );

export const subject = () =>
  fc.constantFrom(
    "fix: repair the renderer",
    "feat: render command groups",
    "feat!: drop the legacy schema",
    "chore: tidy scripts",
    "docs: clarify the review",
    "fix(scope)!: change the marker",
    "feat(release): add a notes template",
    "fix: old behaviour\n\nBREAKING CHANGE: gone",
  );

export const commit = (paths: readonly string[]) =>
  fc.record({ message: subject(), paths: fc.constant([...paths]) });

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

export const unreleasedCommits = () =>
  fc.array(commit(UNRELEASED_PATHS), { minLength: 1, maxLength: 6 });

export type Allocate = typeof realAllocate;
export type Classify = typeof realClassify;
export type TouchesRelease = typeof realTouchesRelease;
export type FormatSemVer = typeof formatSemVer;
export type CompareSemVer = typeof realCompare;

export const allocationSucceeds =
  (allocate: Allocate) =>
  (previous: string): boolean =>
    allocate(previous, { commits: [releasedCommit], changedPaths: [...RELEASED_PATHS] }).ok;

export const strictlyGreater =
  (allocate: Allocate) =>
  (previous: string): boolean => {
    const result = allocate(previous, { commits: [releasedCommit], changedPaths: [...RELEASED_PATHS] });
    if (!result.ok) return true;
    return realCompare(parseSemVer(result.version)!, parseSemVer(previous)!) > 0;
  };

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

export const noReleaseNoAllocate =
  (allocate: Allocate, touchesRelease: TouchesRelease) =>
  (previous: string, commits: readonly Commit[]): boolean => {
    const changedPaths = commits.flatMap((entry) => [...entry.paths]);
    if (touchesRelease(changedPaths)) return true;
    return !allocate(previous, { commits, changedPaths }).ok;
  };

export const unreleasedIsNotRelease =
  (touchesRelease: TouchesRelease) =>
  (paths: readonly string[]): boolean =>
    touchesRelease(paths) === false;

export const releasedIsRelease =
  (touchesRelease: TouchesRelease) =>
  (paths: readonly string[]): boolean =>
    touchesRelease(paths) === true;

export const breakingIsBreaking =
  (classify: Classify) =>
  (commits: readonly Commit[]): boolean =>
    classify(commits) === "breaking";

export const nothingReleasedIsRoutine =
  (classify: Classify, touchesRelease: TouchesRelease) =>
  (commits: readonly Commit[]): boolean => {
    if (commits.some((entry) => touchesRelease(entry.paths))) return true;
    return classify(commits) === "routine";
  };

export const roundTrips =
  (format: FormatSemVer) =>
  (major: number, minor: number, patch: number): boolean => {
    const text = versionOf(major, minor, patch);
    return format(parseSemVer(text)!) === text;
  };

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

export const ordersNumericallyWithinAPrefix =
  (compare: CompareSemVer) =>
  (major: number, minor: number, first: number, second: number): boolean => {
    const a = parseSemVer(versionOf(major, minor, first))!;
    const b = parseSemVer(versionOf(major, minor, second))!;
    return a.patch - b.patch < 0 === compare(a, b) < 0;
  };

export function webInput(): fc.Arbitrary<ProjectInput> {
  const text = fc
    .string({ minLength: 1, maxLength: 24 })
    .filter((value) => !value.includes("{") && !value.includes("}"));
  return fc
    .record({
      identityName: text,
      tagline: text,
      description: text,
      about: text,
      prerequisites: fc.oneof(fc.constant(undefined), text),
      usage: text,
    })
    .map<ProjectInput>((fields) => ({
      schema_version: 2,
      identity: {
        name: fields.identityName,
        tagline: fields.tagline,
        description: fields.description,
        repository: "acme/widgets",
      },
      commands: { install: ["bun install"], check: ["bun run check"] },
      sections: {
        features: fields.about,
        "getting-started": fields.prerequisites ?? "",
        usage: fields.usage,
        development: "",
        "project-structure": "",
        contributing: "",
        license: { spdx: "MIT", path: "LICENSE" },
      },
      references: {
        "repo-metadata": ".github/repo-metadata.json",
        "package-manifest": "package.json",
        outputs: [{ path: "README.md", template: "readme" }],
      },
    }));
}

export const compilerFacts = (): Parameters<typeof compileReadme>[1] =>
  ({
    version: "1.4.2",
    statusMarkers: ["**Status:** Experimental, version {version}."],
    name: "Widgets",
    maturity: "experimental",
  });

export const deterministic =
  (render: typeof compileReadme) =>
  (generated: ProjectInput): boolean =>
    render(generated, compilerFacts()) ===
    render(generated, compilerFacts());

export const substitutesPlaceholders =
  (render: typeof compileReadme) =>
  (generated: ProjectInput): boolean => {
    const input = {
      ...generated,
      identity: { ...generated.identity, name: `${generated.identity.name}-rill-marker` },
    };
    const rendered = render(input, compilerFacts());
    return !rendered.includes("{name}") && !rendered.includes("{version}") && !rendered.includes("{maturity}");
  };
