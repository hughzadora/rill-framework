import { describe, expect, test } from "bun:test";
import { checkFixtures, checkRepository, semgrepAvailable, annotatedRules } from "./rules";

describe("anti-bypass rule fixtures", () => {
  const available = semgrepAvailable();

  test("every rule has a true-positive fixture and no legitimate negative fires", () => {
    const results = checkFixtures(available);
    if (!available) {
      // The gate fails closed rather than passing: a missing scanner is an error.
      expect(results.some((r) => !r.ok && r.message.includes("semgrep is not installed"))).toBe(true);
      return;
    }
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("parses ruleid annotations", () => {
    const text = "x(); // ruleid: rill-no-swallowed-error\n// ruleid: rill-no-test-weakening\n";
    expect([...annotatedRules(text)].sort()).toEqual([
      "rill-no-swallowed-error",
      "rill-no-test-weakening",
    ]);
  });

  test("the repository's own source passes the rules", () => {
    const results = checkRepository(available);
    if (!available) {
      expect(results.some((r) => !r.ok && r.message.includes("semgrep is not installed"))).toBe(true);
      return;
    }
    expect(results.every((r) => r.ok)).toBe(true);
  });
});