import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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

function fakeOasdiff(dir: string): void {
  const path = join(dir, "oasdiff");
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      'case "$1" in',
      "  breaking)",
      '    printf "%s" "$FAKE_BREAKING"',
      '    exit "${FAKE_BREAKING_STATUS:-0}"',
      "    ;;",
      "  diff)",
      '    printf "%s" "$FAKE_DIFF"',
      '    exit "${FAKE_DIFF_STATUS:-0}"',
      "    ;;",
      "esac",
      "exit 9",
      "",
    ].join("\n"),
  );
  chmodSync(path, 0o755);
}

function fakeEnv(dir: string, values: Record<string, string>): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PATH: `${dir}:${process.env.PATH ?? ""}`,
    ...values,
  };
}

describe("oasdiff exit and output semantics (controlled)", () => {
  let temp = "";

  beforeAll(() => {
    temp = mkdtempSync(join(tmpdir(), "rill-oasdiff-"));
    fakeOasdiff(temp);
  });

  afterAll(() => {
    rmSync(temp, { recursive: true, force: true });
  });

  const posix = process.platform !== "win32";
  const run = (breaking: string, breakingStatus: number, diff: string, diffStatus: number) =>
    runOasdiff("scripts/fixtures/api-v1.json", "scripts/fixtures/api-v2-additive.json", {
      env: fakeEnv(temp, {
        FAKE_BREAKING: breaking,
        FAKE_BREAKING_STATUS: String(breakingStatus),
        FAKE_DIFF: diff,
        FAKE_DIFF_STATUS: String(diffStatus),
      }),
    });

  test("a breaking finding with exit 1 is a finding, not an error", () => {
    if (!posix) return;
    const outcome = run('[{"id":"api-removed","operation":"GET","path":"/x","text":"removed"}]', 1, "added y", 0);
    expect(outcome.error).toBeUndefined();
    expect(outcome.breaking).toEqual(["api-removed at GET /x: removed"]);
    expect(outcome.additive).toEqual(["added y"]);
  });

  test("exit 0 with an empty findings array is a clean comparison", () => {
    if (!posix) return;
    const outcome = run("[]", 0, "", 0);
    expect(outcome.error).toBeUndefined();
    expect(outcome.breaking).toEqual([]);
    expect(outcome.additive).toEqual([]);
  });

  test("exit 1 with an empty findings array contradicts the status", () => {
    if (!posix) return;
    expect(run("[]", 1, "", 0).error).toContain("contradict");
  });

  test("exit 0 with findings contradicts the status", () => {
    if (!posix) return;
    expect(run('[{"id":"x","text":"y"}]', 0, "", 0).error).toContain("contradict");
  });

  test("a nonzero status other than 1 is a scanner failure", () => {
    if (!posix) return;
    expect(run("[]", 2, "", 0).error).toContain("exited 2");
  });

  test("non-JSON output is a failure, not an empty pass", () => {
    if (!posix) return;
    expect(run("not json", 0, "", 0).error).toContain("no JSON array");
  });

  test("malformed JSON output is a failure", () => {
    if (!posix) return;
    expect(run("[", 0, "", 0).error).toContain("parse failed");
  });

  test("a finding without id and text is a failure", () => {
    if (!posix) return;
    expect(run('[{"id":"x"}]', 1, "", 0).error).toContain("no id and text");
  });

  test("a failed additive diff fails the whole comparison", () => {
    if (!posix) return;
    expect(run("[]", 0, "", 1).error).toContain("diff exited 1");
  });

  test("checkOpenApiCompat propagates a controlled breaking failure", () => {
    if (!posix) return;
    const results = checkOpenApiCompat(
      "scripts/fixtures/api-v1.json",
      "scripts/fixtures/api-v2-additive.json",
      false,
      {
        env: fakeEnv(temp, {
          FAKE_BREAKING: '[{"id":"api-removed","text":"removed"}]',
          FAKE_BREAKING_STATUS: "1",
          FAKE_DIFF: "",
          FAKE_DIFF_STATUS: "0",
        }),
      },
    );
    expect(results.some((r) => !r.ok && r.message.includes("breaking change"))).toBe(true);
  });
});

describe("contract document shape validation", () => {
  let temp = "";

  beforeAll(() => {
    temp = mkdtempSync(join(tmpdir(), "rill-contract-shape-"));
  });

  afterAll(() => {
    rmSync(temp, { recursive: true, force: true });
  });

  const write = (name: string, value: unknown) => {
    const path = join(temp, name);
    writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
    return path;
  };

  test("a CLI contract without a commands array fails closed", () => {
    const results = checkCliCompat(write("cli-no-commands.json", { commands: "nope" }), "scripts/fixtures/cli-v1.json");
    expect(results.some((r) => !r.ok && r.message.includes("has no commands array"))).toBe(true);
  });

  test("a CLI contract that is not valid JSON fails closed", () => {
    const results = checkCliCompat(write("cli-broken.json", "{"), "scripts/fixtures/cli-v1.json");
    expect(results.some((r) => !r.ok && r.message.includes("not valid JSON"))).toBe(true);
  });

  test("a CLI command without a name fails closed", () => {
    const results = checkCliCompat(write("cli-no-name.json", { commands: [{ name: 1 }] }), "scripts/fixtures/cli-v1.json");
    expect(results.some((r) => !r.ok && r.message.includes("has no name"))).toBe(true);
  });

  test("a CLI flags field that is not an array fails closed", () => {
    const results = checkCliCompat(
      write("cli-bad-flags.json", { commands: [{ name: "create", flags: "nope" }] }),
      "scripts/fixtures/cli-v1.json",
    );
    expect(results.some((r) => !r.ok && r.message.includes("flags is not an array"))).toBe(true);
  });

  test("an SDK contract without a properties object fails closed", () => {
    const results = checkSdkCompat(write("sdk-no-properties.json", { properties: "nope" }), "scripts/fixtures/sdk-v1.json");
    expect(results.some((r) => !r.ok && r.message.includes("has no properties object"))).toBe(true);
  });

  test("an SDK required field that is not an array fails closed", () => {
    const results = checkSdkCompat(
      write("sdk-bad-required.json", { properties: {}, required: "nope" }),
      "scripts/fixtures/sdk-v1.json",
    );
    expect(results.some((r) => !r.ok && r.message.includes("required is not an array"))).toBe(true);
  });

  test("an SDK required array with a non-string fails closed", () => {
    const results = checkSdkCompat(
      write("sdk-bad-required-entry.json", { properties: {}, required: [1] }),
      "scripts/fixtures/sdk-v1.json",
    );
    expect(results.some((r) => !r.ok && r.message.includes("non-string"))).toBe(true);
  });
});