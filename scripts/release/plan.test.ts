import { describe, expect, test } from "bun:test";
import { plan, releaseCommitVersion, type PlanInput } from "./plan";
import type { Commit } from "./version";

const released = ["plugins/rill-framework/skills/rill/SKILL.md"];
const c = (message: string, paths: readonly string[] = released): Commit => ({ message, paths });

function input(overrides: Partial<PlanInput>): PlanInput {
  return {
    previousVersion: "0.1.0",
    canonicalVersion: "0.1.0",
    headCommit: "head-sha",
    headSubject: "fix: something",
    canonicalReleaseCommit: null,
    commits: [c("fix: something")],
    changedPaths: released,
    tagExists: () => false,
    // The previous release is published; nothing else is, unless a test says so.
    releaseExists: (v) => v === "0.1.0",
    ...overrides,
  };
}

describe("releaseCommitVersion", () => {
  test("recognises the automation's release commit", () => {
    expect(releaseCommitVersion("chore(release): v0.1.1")).toBe("0.1.1");
    // Multi-digit components and exact boundaries: a version is not a prefix of
    // a longer one, and the subject is the whole line, not a fragment of it.
    expect(releaseCommitVersion("chore(release): v0.1.10")).toBe("0.1.10");
    expect(releaseCommitVersion("chore(release): v12.34.567")).toBe("12.34.567");
  });

  test("ignores ordinary commits", () => {
    expect(releaseCommitVersion("chore(release): prepare notes")).toBeNull();
    expect(releaseCommitVersion("feat: add")).toBeNull();
  });

  test("does not match the release subject inside a longer line", () => {
    // A merge commit that mentions the release, or a subject with trailing
    // text, is not the automation's own release commit — even when the
    // release text ends the line.
    expect(releaseCommitVersion("Merge chore(release): v0.1.1 into main")).toBeNull();
    expect(releaseCommitVersion("Merge chore(release): v0.1.1")).toBeNull();
    expect(releaseCommitVersion("chore(release): v0.1.1 (#61)")).toBeNull();
  });
});

describe("plan — bootstrap", () => {
  test("the first release tags the committed version without a version commit", () => {
    const result = plan(
      input({
        previousVersion: null,
        canonicalVersion: "0.1.0",
        commits: [],
        changedPaths: [],
        releaseExists: () => null,
      }),
    );
    expect(result).toMatchObject({ action: "tag-and-release", version: "0.1.0", commit: "head-sha" });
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
    expect(plan(input({}))).toMatchObject({ action: "bump-and-open-pr", version: "0.1.1" });
  });

  test("feature bumps MINOR", () => {
    const result = plan(input({ commits: [c("feat: add")], headSubject: "feat: add" }));
    expect(result).toMatchObject({ action: "bump-and-open-pr", version: "0.2.0" });
  });

  test("skips when no released path changed", () => {
    const result = plan(
      input({ changedPaths: ["README.md"], commits: [c("docs: readme", ["README.md"])] }),
    );
    expect(result).toMatchObject({ action: "skip" });
  });

  test("a docs commit quoting BREAKING CHANGE does not force a major bump", () => {
    const result = plan(
      input({
        commits: [c("docs: note\n\nBREAKING CHANGE: gone", ["README.md"]), c("fix: y")],
        changedPaths: [...released, "README.md"],
      }),
    );
    expect(result).toMatchObject({ action: "bump-and-open-pr", version: "0.1.1" });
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
    expect(result).toMatchObject({ action: "tag-and-release", version: "0.1.1", commit: "head-sha" });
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

  test("a release commit at head that rolls the line back is refused", () => {
    const result = plan(
      input({
        previousVersion: "0.2.0",
        canonicalVersion: "0.1.9",
        headSubject: "chore(release): v0.1.9",
        tagExists: () => false,
      }),
    );
    expect(result).toMatchObject({ action: "refuse" });
    if (result.action === "refuse") expect(result.reason).toContain("roll the release line back");
  });

  test("a release commit equal to the latest tag is not a rollback", () => {
    // The run that bumped and tagged 0.2.0 triggers a second run whose head is
    // that same release commit; it must skip or resume, never refuse.
    expect(
      plan(
        input({
          previousVersion: "0.2.0",
          canonicalVersion: "0.2.0",
          headSubject: "chore(release): v0.2.0",
          tagExists: () => true,
          releaseExists: (v) => v === "0.1.0" || v === "0.2.0",
        }),
      ),
    ).toMatchObject({ action: "skip" });
  });
});

describe("plan — recovering a half-finished release", () => {
  test("a tagged but unpublished previous release is published before allocating", () => {
    // HEAD moved on after the release commit; the tag exists, the release does
    // not. The newer version must not be allocated on top of it.
    const result = plan(
      input({
        canonicalVersion: "0.1.1",
        previousVersion: "0.1.1",
        headSubject: "fix: later work",
        tagExists: (v) => v === "0.1.1",
        releaseExists: (v) => (v === "0.1.1" ? false : null),
      }),
    );
    expect(result).toMatchObject({ action: "release-assets-only", version: "0.1.1" });
  });

  test("a committed version with its release commit in range and no tag is tagged at that commit", () => {
    // The bump commit landed but the run died before tagging; HEAD is a later
    // commit. The tag must go on the release commit, not the newer HEAD.
    const result = plan(
      input({
        canonicalVersion: "0.1.1",
        previousVersion: "0.1.0",
        headSubject: "fix: later work",
        canonicalReleaseCommit: "release-sha",
        tagExists: () => false,
      }),
    );
    expect(result).toMatchObject({ action: "tag-and-release", version: "0.1.1", commit: "release-sha" });
  });

  test("a committed version with no release commit anywhere is refused", () => {
    const result = plan(
      input({ canonicalVersion: "0.1.1", previousVersion: "0.1.0", canonicalReleaseCommit: null }),
    );
    expect(result).toMatchObject({ action: "refuse" });
  });

  test("a committed version that is not newer than the previous is refused", () => {
    const result = plan(
      input({
        canonicalVersion: "0.0.9",
        previousVersion: "0.1.0",
        canonicalReleaseCommit: "release-sha",
      }),
    );
    expect(result).toMatchObject({ action: "refuse" });
  });
});

describe("plan — a release delivered by pull request", () => {
  test("an allocated version is delivered as a pull request, never a direct push", () => {
    // The repository's own ruleset refuses pushes to the default branch from
    // any actor, so the version commit must travel through a pull request.
    const result = plan(input({}));
    expect(result).toMatchObject({ action: "bump-and-open-pr", version: "0.1.1" });
    expect("commit" in result).toBe(false);
  });

  test("the merged version commit is tagged at itself, not at the merge or a later commit", () => {
    // After the merge, HEAD's subject is the merge commit but the release
    // commit is an ancestor; the tag belongs on the release commit.
    const result = plan(
      input({
        canonicalVersion: "0.1.1",
        previousVersion: "0.1.0",
        headSubject: "Merge pull request #61 from hughzadora/release/v0.1.1",
        canonicalReleaseCommit: "release-sha",
        commits: [
          c("Merge pull request #61"),
          c("chore(release): v0.1.1"),
          c("feat: the feature that earned the release"),
        ],
      }),
    );
    expect(result).toMatchObject({ action: "tag-and-release", version: "0.1.1", commit: "release-sha" });
  });

  test("a tagged but unpublished merge is published before a newer version is allocated", () => {
    const result = plan(input({ releaseExists: () => false }));
    expect(result).toMatchObject({ action: "release-assets-only", version: "0.1.0" });
  });

  test("a merged release commit that was already tagged and released is skipped", () => {
    const result = plan(
      input({
        canonicalVersion: "0.1.0",
        previousVersion: "0.1.0",
        headSubject: "chore(release): v0.1.0",
        canonicalReleaseCommit: "release-sha",
        tagExists: () => true,
      }),
    );
    expect(result).toMatchObject({ action: "skip" });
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

describe("plan — unknown release state", () => {
  test("a local run does not treat an unknown release as missing", () => {
    const result = plan(input({ releaseExists: () => null }));
    expect(result).toMatchObject({ action: "bump-and-open-pr", version: "0.1.1" });
  });

  test("a local run skips a tagged release commit whose state it cannot see", () => {
    const result = plan(
      input({
        canonicalVersion: "0.1.1",
        headSubject: "chore(release): v0.1.1",
        tagExists: () => true,
        releaseExists: () => null,
      }),
    );
    expect(result).toMatchObject({ action: "skip" });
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

  test("refuses to allocate a version that is already published", () => {
    expect(
      plan(input({ releaseExists: (v) => v === "0.1.0" || v === "0.1.1" })),
    ).toMatchObject({ action: "refuse" });
  });
});

describe("plan — malformed latest tag", () => {
  test("a release commit with an unparsable previous tag refuses instead of throwing", () => {
    const result = plan(
      input({
        previousVersion: "0.2.0-rc1",
        canonicalVersion: "0.2.0",
        headSubject: "chore(release): v0.2.0",
      }),
    );
    expect(result).toMatchObject({ action: "refuse" });
  });
});

describe("plan — precise version comparison", () => {
  test("a huge head version that rounds into the latest tag is refused", () => {
    // Number() parses 9007199254740993 and 9007199254740992 to the same value.
    // A naive `< 0` comparison would let the smaller one be tagged.
    const result = plan(
      input({
        previousVersion: "9007199254740993.0.0",
        canonicalVersion: "9007199254740992.0.0",
        headSubject: "chore(release): v9007199254740992.0.0",
      }),
    );
    expect(result).toMatchObject({ action: "refuse" });
  });

  test("a release commit at head with no previous release does not compare against null", () => {
    // The bootstrap path has no latest tag. A rollback check that ignores the
    // null guard would compare against a null version and crash.
    const result = plan(
      input({
        previousVersion: null,
        canonicalVersion: "0.1.0",
        headSubject: "chore(release): v0.1.0",
        tagExists: () => false,
        releaseExists: () => null,
      }),
    );
    expect(result).toMatchObject({ action: "tag-and-release", version: "0.1.0" });
  });

  test("a hand-edited version that is malformed is refused before any comparison", () => {
    // isNewer must not crash on a canonicalVersion that is not MAJOR.MINOR.PATCH.
    const result = plan(
      input({ canonicalVersion: "0.1.x", previousVersion: "0.1.0" }),
    );
    expect(result).toMatchObject({ action: "refuse" });
  });
});
