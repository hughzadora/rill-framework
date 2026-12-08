import { describe, expect, test } from "bun:test";
import { releaseNotes } from "./index";
import type { Commit } from "./version";

const c = (message: string): Commit => ({ message, paths: [] });

describe("releaseNotes", () => {
  test("groups breaking, features, and other changes", () => {
    const notes = releaseNotes([c("feat: add"), c("fix: repair"), c("feat!: remove")]);
    expect(notes).toContain("### Breaking changes\n\n- feat!: remove");
    expect(notes).toContain("### Features\n\n- feat: add");
    expect(notes).toContain("### Other changes\n\n- fix: repair");
  });

  test("omits a release commit from the notes", () => {
    const notes = releaseNotes([c("chore(release): v0.1.1"), c("fix: repair")]);
    expect(notes).not.toContain("chore(release)");
    expect(notes).toContain("fix: repair");
  });

  test("uses only the subject line, not the body", () => {
    const notes = releaseNotes([c("fix: repair\n\nA long body that should not appear.")]);
    expect(notes).toContain("fix: repair");
    expect(notes).not.toContain("long body");
  });

  test("returns an empty string when there is nothing to say", () => {
    expect(releaseNotes([c("chore(release): v0.1.1")])).toBe("");
  });
});
