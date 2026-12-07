import { describe, expect, test } from "bun:test";
import { plan, releaseCommitVersion, type PlanInput } from "./plan";
import type { Commit } from "./version";

const released = ["skills/rill/SKILL.md"];
const c = (message: string): Commit => ({ message });

function input(overrides: Partial<PlanInput>): PlanInput {
  return {
    previousVersion: "0.1.0",
    canonicalVersion: "0.1.0",
    headSubject: "fix: something",
    commits: [c("fix: something")],
    changedPaths: released,
    tagExists: () => false,
    releaseExists: () => false,
    ...overrides,
  };
}

describe("releaseCommitVersion", () => {
  test("recognises the automation's release commit", () => {
    expect(releaseCommitVersion("chore(release): v0.1.1")).toBe("0.1.1");
  });

  test("ignores ordinary commits", () => {
    expect(releaseCommitVersion("chore(release): prepare notes")).toBeNull();
    expect(releaseCommitVersion("feat: add")).toBeNull();
  });
});

describe("plan — bootstrap", () => {
  test("first release uses the committed version verbatim", () => {
    const result = plan(input({ previousVersion: null, canonicalVersion: "0.1.0", commits: [] }));
    expect(result).toMatchObject({ action: "bump-and-release", version: "0.1.0" });
  });

  test("skips when the bootstrap version is already tagged", () => {
    const result = plan(input({ previousVersion: null, tagExists: () => true }));
    expect(result).toMatchObject({ action: "skip" });
  });

  test("refuses when a GitHub Release exists but no tag does", () => {
    const result = plan(input({ previousVersion: null, releaseExists: () => true }));
    expect(result).toMatchObject({ action: "refuse" });
  });
});

describe("plan — allocation", () => {
  test("routine release bumps PATCH", () => {
    expect(plan(input({}))).toMatchObject({ action: "bump-and-release", version: "0.1.1" });
  });

  test("feature bumps MINOR", () => {
    const result = plan(input({ commits: [c("feat: add")], headSubject: "feat: add" }));
    expect(result).toMatchObject({ action: "bump-and-release", version: "0.2.0" });
  });

  test("skips when no released path changed", () => {
    const result = plan(input({ changedPaths: ["README.md", ".github/workflows/release.yml"] }));
    expect(result).toMatchObject({ action: "skip" });
  });
});

describe("plan — no recursive bump", () => {
  test("a release commit at head with no tag resumes tagging, not bumping", () => {
    const result = plan(
      input({
        canonicalVersion: "0.1.1",
        headSubject: "chore(release): v0.1.1",
        commits: [c("fix: something")],
      }),
    );
    expect(result).toMatchObject({ action: "tag-and-release", version: "0.1.1" });
  });

  test("a release commit with a tag but no release publishes assets only", () => {
    const result = plan(
      input({
        canonicalVersion: "0.1.1",
        headSubject: "chore(release): v0.1.1",
        tagExists: () => true,
        releaseExists: () => false,
      }),
    );
    expect(result).toMatchObject({ action: "release-assets-only", version: "0.1.1" });
  });

  test("a fully released head skips", () => {
    const result = plan(
      input({
        canonicalVersion: "0.1.1",
        headSubject: "chore(release): v0.1.1",
        tagExists: () => true,
        releaseExists: () => true,
      }),
    );
    expect(result).toMatchObject({ action: "skip" });
  });

  test("a release commit whose plugin.json disagrees is refused", () => {
    const result = plan(
      input({ canonicalVersion: "0.1.0", headSubject: "chore(release): v0.1.1" }),
    );
    expect(result).toMatchObject({ action: "refuse" });
  });
});

describe("plan — drift and refusal", () => {
  test("a hand-edited version is refused, not released", () => {
    const result = plan(input({ canonicalVersion: "0.3.0", previousVersion: "0.1.0" }));
    expect(result).toMatchObject({ action: "refuse" });
  });

  test("a malformed previous version is refused", () => {
    const result = plan(input({ previousVersion: "v0.1.0" }));
    expect(result).toMatchObject({ action: "refuse" });
  });
});

describe("plan — retry determinism", () => {
  test("the same inputs always yield the same action", () => {
    const first = plan(input({}));
    const second = plan(input({}));
    expect(second).toEqual(first);
  });

  test("refuses to allocate a version whose tag already exists", () => {
    // The latest tag is 0.1.0 but 0.1.1 is tagged too: release state is
    // inconsistent, so refuse before committing rather than fail at tag time.
    expect(plan(input({ tagExists: (v) => v === "0.1.1" }))).toMatchObject({
      action: "refuse",
    });
  });
});