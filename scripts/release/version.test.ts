import { describe, expect, test } from "bun:test";
import {
  allocate,
  classify,
  compareSemVer,
  formatSemVer,
  isBreaking,
  isFeature,
  parseSemVer,
  touchesRelease,
  type Commit,
} from "./version";

const releasedPaths = ["plugins/rill-framework/skills/rill/SKILL.md"];
const c = (message: string, paths: readonly string[] = releasedPaths): Commit => ({ message, paths });

describe("parseSemVer", () => {
  test("accepts strict MAJOR.MINOR.PATCH", () => {
    expect(parseSemVer("0.1.0")).toEqual({ major: 0, minor: 1, patch: 0 });
    expect(parseSemVer("12.34.567")).toEqual({ major: 12, minor: 34, patch: 567 });
  });

  test("rejects a v prefix, prerelease, build metadata, and partial versions", () => {
    for (const bad of ["v0.1.0", "0.1", "0.1.0-rc.1", "0.1.0+build", "", "1.2.3.4"]) {
      expect(parseSemVer(bad)).toBeNull();
    }
  });

  test("accepts surrounding whitespace by trimming", () => {
    // The parser trims before matching, so a version wrapped in whitespace is
    // still a version — the trim is what a mutation must not remove.
    expect(parseSemVer(" 0.1.0 ")).toEqual({ major: 0, minor: 1, patch: 0 });
    expect(parseSemVer("\t0.1.0\n")).toEqual({ major: 0, minor: 1, patch: 0 });
  });
});

describe("compareSemVer", () => {
  test("orders numerically, not lexicographically", () => {
    const a = parseSemVer("0.1.10")!;
    const b = parseSemVer("0.1.9")!;
    expect(compareSemVer(a, b)).toBeGreaterThan(0);
    expect(compareSemVer(b, a)).toBeLessThan(0);
    expect(compareSemVer(a, a)).toBe(0);
  });

  test("orders across every component, in sign, not just magnitude", () => {
    // A comparison that adds instead of subtracts still agrees when the shared
    // components are equal; only a cross-component case exposes it.
    const older = parseSemVer("0.9.9")!;
    const newer = parseSemVer("1.0.0")!;
    expect(compareSemVer(newer, older)).toBeGreaterThan(0);
    expect(compareSemVer(older, newer)).toBeLessThan(0);

    const newerMinor = parseSemVer("0.2.0")!;
    const olderMinor = parseSemVer("0.1.5")!;
    expect(compareSemVer(newerMinor, olderMinor)).toBeGreaterThan(0);
    expect(compareSemVer(olderMinor, newerMinor)).toBeLessThan(0);
  });
});

describe("isBreaking", () => {
  test("detects the subject bang marker", () => {
    expect(isBreaking(c("feat!: drop node 18"))).toBe(true);
    expect(isBreaking(c("fix(compiler)!: change schema shape"))).toBe(true);
  });

  test("detects a BREAKING CHANGE footer in the body", () => {
    expect(isBreaking(c("feat: add config\n\nBREAKING CHANGE: the old key is gone"))).toBe(true);
    expect(isBreaking(c("refactor: tidy\n\nBREAKING-CHANGE: renamed"))).toBe(true);
  });

  test("does not fire on ordinary subjects", () => {
    expect(isBreaking(c("feat: add config"))).toBe(false);
    expect(isBreaking(c("docs: mention breaking changes in prose"))).toBe(false);
  });

  test("returns false, and does not throw, on a subject that is not a conventional commit", () => {
    // The optional chaining is load-bearing: without it, a subject with no
    // `type:` at all makes the parser throw instead of answering false.
    expect(isBreaking(c("Merge pull request #61 from feature/branch"))).toBe(false);
    expect(isBreaking(c("release notes for v0.1.0"))).toBe(false);
  });

  test("does not fire on the footer text quoted mid-line in prose", () => {
    // The footer anchor requires the line to start with BREAKING CHANGE;
    // a mention inside a sentence is not a footer.
    expect(isBreaking(c("docs: see\nthe BREAKING CHANGE: section of the guide"))).toBe(false);
  });
});

describe("isFeature", () => {
  test("matches feat with and without a scope", () => {
    expect(isFeature(c("feat: add"))).toBe(true);
    expect(isFeature(c("feat(portal): add"))).toBe(true);
  });

  test("does not match other types", () => {
    expect(isFeature(c("fix: repair"))).toBe(false);
    expect(isFeature(c("feature: spelled out"))).toBe(false);
  });

  test("returns false, and does not throw, on a subject that is not a conventional commit", () => {
    expect(isFeature(c("Merge pull request #61 from feature/branch"))).toBe(false);
    expect(isFeature(c("release: v0.1.0 notes"))).toBe(false);
  });

  test("does not match a type mention mid-subject", () => {
    // The subject anchor requires the type at the start of the line.
    expect(isFeature(c("Merge feat: y from a side branch"))).toBe(false);
  });
});

describe("classify", () => {
  test("breaking beats feature beats routine", () => {
    expect(classify([c("fix: x"), c("feat: y"), c("feat!: z")])).toBe("breaking");
    expect(classify([c("fix: x"), c("feat: y")])).toBe("feature");
    expect(classify([c("fix: x"), c("docs: y")])).toBe("routine");
  });

  test("ignores commits whose own diff reaches no released path", () => {
    // A docs commit that quotes the footer, and a feat that only touches
    // scripts, must not set the bump.
    expect(classify([c("docs: note\n\nBREAKING CHANGE: gone", ["README.md"]), c("feat: tooling", ["scripts/x.ts"])])).toBe(
      "routine",
    );
  });

  test("a breaking commit that reaches released content still counts", () => {
    expect(classify([c("fix: y"), c("feat!: drop", ["plugins/rill-framework/skills/rill/SKILL.md"])])).toBe("breaking");
  });
});

describe("touchesRelease", () => {
  test("counts only native plugin payload and compiler package", () => {
    expect(touchesRelease(["plugin.json"])).toBe(true);
    expect(touchesRelease(["plugins/rill-framework/hooks/hooks.json"])).toBe(true);
    expect(touchesRelease(["plugins/rill-framework/hooks/rill-session.mjs"])).toBe(true);
    expect(touchesRelease(["plugins/rill-framework/hooks/rill-session.test.ts"])).toBe(false);
    expect(touchesRelease(["plugins/rill-framework/skills/rill/SKILL.md"])).toBe(true);
    expect(touchesRelease(["packages/rill-compiler/src/compile.ts"])).toBe(true);
    expect(touchesRelease([".claude-plugin/marketplace.json"])).toBe(true);
    expect(touchesRelease([".agents/plugins/marketplace.json"])).toBe(true);
  });

  test("ignores Framework-internal files and legacy runtime paths", () => {
    for (const path of ["README.md", "scripts/check.ts", ".github/workflows/release.yml", "LICENSE", "skills/rill/SKILL.md", "hooks/hooks.json"]) {
      expect(touchesRelease([path])).toBe(false);
    }
  });

  test("ignores tests and fixtures inside the package", () => {
    expect(touchesRelease(["packages/rill-compiler/src/compile.test.ts"])).toBe(false);
    expect(touchesRelease(["packages/rill-compiler/fixtures/web/rill-compiler.json"])).toBe(false);
    expect(touchesRelease(["packages/rill-compiler/test/helpers.ts"])).toBe(false);
    expect(touchesRelease(["packages/rill-compiler/node_modules/left-pad/index.js"])).toBe(false);
  });

  test("the unreleased patterns anchor to the path, not a substring", () => {
    // A path that merely contains an unreleased pattern, or extends a test
    // file's name, is not itself unreleased.
    expect(touchesRelease(["packages/rill-compiler/src/compile.test.ts.backup"])).toBe(true);
    expect(touchesRelease(["plugins/rill-framework/packages/rill-compiler/fixtures/y"])).toBe(true);
    expect(touchesRelease(["plugins/rill-framework/packages/rill-compiler/test/y"])).toBe(true);
    expect(touchesRelease(["plugins/rill-framework/packages/rill-compiler/node_modules/y"])).toBe(true);
  });

  test("is true if any path in the list is released", () => {
    expect(touchesRelease(["README.md", "plugins/rill-framework/skills/rill/SKILL.md"])).toBe(true);
  });
});

describe("allocate", () => {
  const released = ["packages/rill-compiler/src/compile.ts"];

  test("routine release increments PATCH and keeps the series long", () => {
    const result = allocate("0.1.9", { commits: [c("fix: repair")], changedPaths: released });
    expect(result).toMatchObject({ ok: true, version: "0.1.10", kind: "patch" });
  });

  test("PATCH is a plain integer, never zero-padded", () => {
    const result = allocate("0.1.9999", { commits: [c("chore(release): bump")], changedPaths: released });
    expect(result).toMatchObject({ ok: true, version: "0.1.10000" });
  });

  test("feature bumps MINOR and resets PATCH", () => {
    const result = allocate("0.1.7", { commits: [c("feat: add")], changedPaths: released });
    expect(result).toMatchObject({ ok: true, version: "0.2.0", kind: "minor" });
  });

  test("breaking before 1.0.0 bumps MINOR", () => {
    const result = allocate("0.2.3", { commits: [c("feat!: change")], changedPaths: released });
    expect(result).toMatchObject({ ok: true, version: "0.3.0", kind: "minor", classification: "breaking" });
  });

  test("breaking at or above 1.0.0 bumps MAJOR", () => {
    const result = allocate("1.2.3", { commits: [c("fix!: change")], changedPaths: released });
    expect(result).toMatchObject({ ok: true, version: "2.0.0", kind: "major" });
  });

  test("feature at 1.2.3 bumps MINOR", () => {
    expect(allocate("1.2.3", { commits: [c("feat: x")], changedPaths: released })).toMatchObject({
      version: "1.3.0",
      kind: "minor",
    });
  });

  test("routine at 1.2.3 bumps PATCH", () => {
    expect(allocate("1.2.3", { commits: [c("fix: x")], changedPaths: released })).toMatchObject({
      version: "1.2.4",
      kind: "patch",
    });
  });

  test("is always strictly greater than the previous version", () => {
    for (const previous of ["0.0.1", "0.1.9", "1.0.0", "3.4.5"]) {
      for (const message of ["fix: x", "feat: y", "feat!: z"]) {
        const result = allocate(previous, { commits: [c(message)], changedPaths: released });
        if (!result.ok) throw new Error(`expected an allocation for ${previous} ${message}`);
        expect(compareSemVer(parseSemVer(result.version)!, parseSemVer(previous)!)).toBeGreaterThan(0);
      }
    }
  });

  test("skips when no commits are in range", () => {
    const result = allocate("0.1.0", { commits: [], changedPaths: released });
    expect(result).toMatchObject({ ok: false, skipped: true });
  });

  test("skips when no released path changed", () => {
    const result = allocate("0.1.0", {
      commits: [c("feat: portal docs")],
      changedPaths: ["README.md", "scripts/check.ts", ".github/workflows/release.yml"],
    });
    expect(result).toMatchObject({ ok: false, skipped: true });
  });

  test("skips when only tests and fixtures changed", () => {
    const result = allocate("0.1.0", {
      commits: [c("test: more cases")],
      changedPaths: ["packages/rill-compiler/src/compile.test.ts"],
    });
    expect(result).toMatchObject({ ok: false, skipped: true });
  });

  test("fails, not skips, on a malformed previous version", () => {
    const result = allocate("v0.1.0", { commits: [c("feat: x")], changedPaths: released });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.skipped).toBeFalsy();
  });

  test("a breaking footer in a released commit forces the breaking classification", () => {
    const result = allocate("0.1.0", {
      commits: [c("docs: note\n\nBREAKING CHANGE: gone"), c("fix: y")],
      changedPaths: released,
    });
    expect(result).toMatchObject({ ok: true, classification: "breaking" });
  });

  test("a breaking footer in a commit that touches no released path is only routine", () => {
    // The overall range touches released content (so a release happens), but
    // the commit carrying the footer only edited the README.
    const result = allocate("0.1.0", {
      commits: [c("docs: note\n\nBREAKING CHANGE: gone", ["README.md"]), c("fix: y", released)],
      changedPaths: [...released, "README.md"],
    });
    expect(result).toMatchObject({ ok: true, classification: "routine", kind: "patch", version: "0.1.1" });
  });
});
