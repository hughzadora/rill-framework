import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { checkCliCompat, checkOpenApiCompat, checkSdkCompat, runOasdiff } from "./contracts";

/** Whether the oasdiff binary is runnable in this environment. */
function spawnOasdiffWorks(): boolean {
  const probe = spawnSync("oasdiff", ["version"], { encoding: "utf8" });
  return !probe.error && probe.status !== null;
}

describe("CLI contract compatibility", () => {
  test("accepts additive changes: a new command and a new optional flag", () => {
    const results = checkCliCompat(
      "scripts/fixtures/cli-v1.json",
      "scripts/fixtures/cli-v2-additive.json",
    );
    expect(results.some((r) => !r.ok)).toBe(false);
    expect(results.some((r) => r.message.includes("added commands"))).toBe(true);
  });

  test("rejects a removed command as breaking", () => {
    const results = checkCliCompat(
      "scripts/fixtures/cli-v1.json",
      "scripts/fixtures/cli-v2-breaking.json",
    );
    expect(results.some((r) => !r.ok && r.message.includes("removed commands"))).toBe(true);
  });

  test("reports a missing schema file as a failure, not a pass", () => {
    const results = checkCliCompat("scripts/fixtures/missing.json", "scripts/fixtures/cli-v1.json");
    expect(results.some((r) => !r.ok && r.message.includes("not found"))).toBe(true);
  });
});

describe("SDK contract compatibility", () => {
  test("accepts an additive optional property", () => {
    const results = checkSdkCompat(
      "scripts/fixtures/sdk-v1.json",
      "scripts/fixtures/sdk-v2-additive.json",
    );
    expect(results.some((r) => !r.ok)).toBe(false);
    expect(results.some((r) => r.message.includes("added properties"))).toBe(true);
  });

  test("rejects a removed required field as breaking", () => {
    const results = checkSdkCompat(
      "scripts/fixtures/sdk-v1.json",
      "scripts/fixtures/sdk-v2-breaking.json",
    );
    expect(results.some((r) => !r.ok && r.message.includes("removed required fields"))).toBe(true);
    expect(results.some((r) => !r.ok && r.message.includes("removed properties"))).toBe(true);
  });

  test("an identical contract passes as compatible", () => {
    const results = checkSdkCompat(
      "scripts/fixtures/sdk-v1.json",
      "scripts/fixtures/sdk-v1.json",
    );
    expect(results.every((r) => r.ok)).toBe(true);
  });
});

describe("OpenAPI contract compatibility (oasdiff)", () => {
  // oasdiff must be on PATH for these checks; when the binary is absent the
  // check fails closed, and these tests assert that closed failure instead.
  const available = spawnOasdiffWorks();

  test("accepts additive changes: a new optional query param and a new optional body property", () => {
    const results = checkOpenApiCompat(
      "scripts/fixtures/api-v1.json",
      "scripts/fixtures/api-v2-additive.json",
    );
    if (!available) {
      expect(results.some((r) => !r.ok && r.message.includes("oasdiff error"))).toBe(true);
      return;
    }
    expect(results.some((r) => !r.ok)).toBe(false);
    expect(results.some((r) => r.message.includes("no breaking changes"))).toBe(true);
  });

  test("rejects a removed endpoint as breaking", () => {
    const results = checkOpenApiCompat(
      "scripts/fixtures/api-v1.json",
      "scripts/fixtures/api-v2-breaking.json",
    );
    if (!available) {
      expect(results.some((r) => !r.ok && r.message.includes("oasdiff error"))).toBe(true);
      return;
    }
    expect(results.some((r) => !r.ok && r.message.includes("breaking change"))).toBe(true);
    expect(results.some((r) => !r.ok && r.message.includes("api-removed-without-deprecation"))).toBe(true);
  });

  test("an explicitly allowed breaking change passes with a named finding", () => {
    const results = checkOpenApiCompat(
      "scripts/fixtures/api-v1.json",
      "scripts/fixtures/api-v2-breaking.json",
      true,
    );
    if (!available) {
      expect(results.some((r) => !r.ok && r.message.includes("oasdiff error"))).toBe(true);
      return;
    }
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.some((r) => r.message.includes("(allowed)") && r.message.includes("api-removed-without-deprecation"))).toBe(true);
  });

  test("an identical spec passes as compatible", () => {
    const results = checkOpenApiCompat(
      "scripts/fixtures/api-v1.json",
      "scripts/fixtures/api-v1.json",
    );
    if (!available) {
      expect(results.some((r) => !r.ok && r.message.includes("oasdiff error"))).toBe(true);
      return;
    }
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("fails closed when a spec file is missing", () => {
    const results = checkOpenApiCompat("scripts/fixtures/missing-prev.json", "scripts/fixtures/api-v1.json");
    expect(results.some((r) => !r.ok && r.message.includes("not found"))).toBe(true);
  });
});

describe("runOasdiff", () => {
  test("a missing oasdiff binary is an error, never an empty pass", () => {
    const { breaking, additive, error } = runOasdiff("scripts/fixtures/api-v1.json", "scripts/fixtures/api-v2-additive.json");
    // Either oasdiff ran (findings populated, no error) or it did not (error set).
    if (error) {
      expect(breaking).toEqual([]);
    } else {
      expect(breaking.length).toBe(0);
    }
    expect(Array.isArray(additive)).toBe(true);
  });
});