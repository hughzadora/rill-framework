import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkCliCompat, checkOpenApiCompat, checkSdkCompat, runOasdiff } from "./contracts";

/** Whether the oasdiff binary is runnable in this environment. */
function spawnOasdiffWorks(): boolean {
  // `oasdiff breaking --help`, not `version`: version is not an oasdiff
  // subcommand, so a runnable binary exits 0 for help and a broken one does not.
  const probe = spawnSync("oasdiff", ["breaking", "--help"], { encoding: "utf8" });
  return !probe.error && probe.status === 0;
}

describe("CLI contract compatibility", () => {
  let temp = "";

  beforeAll(() => {
    temp = mkdtempSync(join(tmpdir(), "rill-cli-contract-"));
  });

  afterAll(() => {
    rmSync(temp, { recursive: true, force: true });
  });

  const write = (name: string, value: unknown) => {
    const path = join(temp, name);
    writeFileSync(path, JSON.stringify(value));
    return path;
  };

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

  test("rejects a newly required flag as breaking", () => {
    const results = checkCliCompat(
      write("cli-optional-flag.json", {
        commands: [{ name: "create", flags: [{ name: "name", required: false }] }],
      }),
      write("cli-required-flag.json", {
        commands: [{ name: "create", flags: [{ name: "name", required: true }] }],
      }),
    );
    expect(results.some((r) => !r.ok && r.message.includes("newly required flags"))).toBe(true);
  });

  test("rejects a brand-new required flag as breaking", () => {
    const results = checkCliCompat(
      write("cli-no-flags.json", { commands: [{ name: "create", flags: [] }] }),
      write("cli-new-required-flag.json", {
        commands: [{ name: "create", flags: [{ name: "token", required: true }] }],
      }),
    );
    expect(results.some((r) => !r.ok && r.message.includes("newly required flags"))).toBe(true);
  });

  test("accepts relaxing a required flag to optional", () => {
    const results = checkCliCompat(
      write("cli-required-before.json", {
        commands: [{ name: "create", flags: [{ name: "name", required: true }] }],
      }),
      write("cli-optional-after.json", {
        commands: [{ name: "create", flags: [{ name: "name", required: false }] }],
      }),
    );
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("rejects a newly required arg as breaking", () => {
    const results = checkCliCompat(
      write("cli-optional-arg.json", {
        commands: [{ name: "create", args: [{ name: "target" }] }],
      }),
      write("cli-required-arg.json", {
        commands: [{ name: "create", args: [{ name: "target", required: true }] }],
      }),
    );
    expect(results.some((r) => !r.ok && r.message.includes("newly required args"))).toBe(true);
  });

  test("rejects a brand-new required arg as breaking", () => {
    const results = checkCliCompat(
      write("cli-no-args.json", { commands: [{ name: "create", args: [] }] }),
      write("cli-new-required-arg.json", {
        commands: [{ name: "create", args: [{ name: "target", required: true }] }],
      }),
    );
    expect(results.some((r) => !r.ok && r.message.includes("newly required args"))).toBe(true);
  });

  test("rejects a changed flag type as breaking", () => {
    const results = checkCliCompat(
      write("cli-string-flag.json", {
        commands: [{ name: "create", flags: [{ name: "limit", type: "string" }] }],
      }),
      write("cli-number-flag.json", {
        commands: [{ name: "create", flags: [{ name: "limit", type: "number" }] }],
      }),
    );
    expect(results.some((r) => !r.ok && r.message.includes("changed flag types"))).toBe(true);
  });
});

describe("SDK contract compatibility", () => {
  let temp = "";

  beforeAll(() => {
    temp = mkdtempSync(join(tmpdir(), "rill-sdk-contract-"));
  });

  afterAll(() => {
    rmSync(temp, { recursive: true, force: true });
  });

  const write = (name: string, value: unknown) => {
    const path = join(temp, name);
    writeFileSync(path, JSON.stringify(value));
    return path;
  };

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

  test("rejects a newly required property as breaking", () => {
    const results = checkSdkCompat(
      write("sdk-optional.json", { properties: { name: { type: "string" } } }),
      write("sdk-required.json", { properties: { name: { type: "string" } }, required: ["name"] }),
    );
    expect(results.some((r) => !r.ok && r.message.includes("newly required properties"))).toBe(true);
  });

  test("rejects a brand-new required property as breaking", () => {
    const results = checkSdkCompat(
      write("sdk-no-age.json", { properties: { name: { type: "string" } } }),
      write("sdk-new-age.json", { properties: { name: { type: "string" }, age: { type: "number" } }, required: ["age"] }),
    );
    expect(results.some((r) => !r.ok && r.message.includes("newly required properties"))).toBe(true);
  });

  test("accepts relaxing a required property to optional", () => {
    const results = checkSdkCompat(
      write("sdk-required-before.json", { properties: { name: { type: "string" } }, required: ["name"] }),
      write("sdk-optional-after.json", { properties: { name: { type: "string" } } }),
    );
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("rejects a changed property type as breaking", () => {
    const results = checkSdkCompat(
      write("sdk-string.json", { properties: { name: { type: "string" } } }),
      write("sdk-number.json", { properties: { name: { type: "number" } } }),
    );
    expect(results.some((r) => !r.ok && r.message.includes("changed property types"))).toBe(true);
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
  const posix = process.platform !== "win32";

  test("a missing oasdiff binary is an error, never an empty pass", () => {
    if (!posix) return;
    const emptyPath = mkdtempSync(join(tmpdir(), "rill-oasdiff-missing-"));
    try {
      const { breaking, additive, error } = runOasdiff(
        "scripts/fixtures/api-v1.json",
        "scripts/fixtures/api-v2-additive.json",
        { command: join(emptyPath, "missing-oasdiff") },
      );
      expect(error).toBeDefined();
      expect(breaking).toEqual([]);
      expect(additive).toEqual([]);
    } finally {
      rmSync(emptyPath, { recursive: true, force: true });
    }
  });
});

function fakeOasdiff(dir: string): void {
  const path = join(dir, "oasdiff");
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      'if [ "$FAKE_SILENT_WITHOUT_CONFIG" = "1" ]; then',
      '  case " $* " in',
      '    *" --config "*) ;;',
      '    *) printf "%s" "[]"; exit 0 ;;',
      "  esac",
      "fi",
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
  const run = (
    breaking: string,
    breakingStatus: number,
    diff: string,
    diffStatus: number,
    extra: Record<string, string> = {},
  ) =>
    runOasdiff("scripts/fixtures/api-v1.json", "scripts/fixtures/api-v2-additive.json", {
      env: fakeEnv(temp, {
        FAKE_BREAKING: breaking,
        FAKE_BREAKING_STATUS: String(breakingStatus),
        FAKE_DIFF: diff,
        FAKE_DIFF_STATUS: String(diffStatus),
        ...extra,
      }),
    });

  test("a breaking finding with exit 1 is a finding, not an error", () => {
    if (!posix) return;
    const outcome = run('[{"id":"api-removed","operation":"GET","path":"/x","text":"removed","level":3}]', 1, "{}", 0);
    expect(outcome.error).toBeUndefined();
    expect(outcome.breaking).toEqual(["api-removed at GET /x: removed"]);
    expect(outcome.additive).toEqual([]);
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

  test("exit 0 with a level-2 warning is a clean comparison", () => {
    if (!posix) return;
    const outcome = run('[{"id":"api-warn","operation":"GET","path":"/x","text":"warn","level":2}]', 0, "{}", 0);
    expect(outcome.error).toBeUndefined();
    expect(outcome.breaking).toEqual([]);
    expect(outcome.warnings).toEqual(["api-warn at GET /x: warn"]);
  });

  test("exit 0 with a level-3 finding contradicts the status", () => {
    if (!posix) return;
    expect(run('[{"id":"x","text":"y","level":3}]', 0, "", 0).error).toContain("contradict");
  });

  test("a finding without a severity level fails closed", () => {
    if (!posix) return;
    expect(run('[{"id":"x","text":"y"}]', 1, "", 0).error).toContain("no level");
  });

  test("an ambient oasdiff config cannot silence the breaking scan", () => {
    if (!posix) return;
    // The fake reports no breaking changes unless --config is passed, which
    // models an ambient .oasdiff.yaml or OASDIFF_CONFIG narrowing the scope.
    const outcome = run('[{"id":"x","text":"removed","level":3}]', 1, "{}", 0, {
      FAKE_SILENT_WITHOUT_CONFIG: "1",
    });
    expect(outcome.error).toBeUndefined();
    expect(outcome.breaking).toEqual(["x at ? : removed"]);
  });

  test("an additive diff actually uses the structured changed field name", () => {
    if (!posix) return;
    const outcome = run("[]", 0, '{"paths":{"/pets":{"get":{"parameters":{"added":[{"name":"limit"}]}}}}}', 0);
    expect(outcome.error).toBeUndefined();
    expect(outcome.additive.some((entry) => entry.includes("limit"))).toBe(true);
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
    expect(run('[{"id":"x","level":3}]', 1, "", 0).error).toContain("no id and text");
  });

  test("a failed additive diff fails the whole comparison", () => {
    if (!posix) return;
    expect(run("[]", 0, "", 1).error).toContain("diff exited 1");
  });

  test("non-blocking warnings are reported without failing the gate", () => {
    if (!posix) return;
    const results = checkOpenApiCompat(
      "scripts/fixtures/api-v1.json",
      "scripts/fixtures/api-v2-additive.json",
      false,
      {
        env: fakeEnv(temp, {
          FAKE_BREAKING: '[{"id":"api-warn","text":"warn","level":2}]',
          FAKE_BREAKING_STATUS: "0",
          FAKE_DIFF: "{}",
          FAKE_DIFF_STATUS: "0",
        }),
      },
    );
    expect(results.every((r) => r.ok)).toBe(true);
    expect(results.some((r) => r.message.includes("non-blocking warning") && r.message.includes("api-warn"))).toBe(true);
  });

  test("checkOpenApiCompat propagates a controlled breaking failure", () => {
    if (!posix) return;
    const results = checkOpenApiCompat(
      "scripts/fixtures/api-v1.json",
      "scripts/fixtures/api-v2-additive.json",
      false,
      {
        env: fakeEnv(temp, {
          FAKE_BREAKING: '[{"id":"api-removed","text":"removed","level":3}]',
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

  test("an SDK property that is not a JSON object fails closed", () => {
    const results = checkSdkCompat(
      write("sdk-bad-property.json", { properties: { name: "nope" } }),
      "scripts/fixtures/sdk-v1.json",
    );
    expect(results.some((r) => !r.ok && r.message.includes('property "name" is not a JSON object'))).toBe(true);
  });

  test("accepts an unchanged JSON Schema type union", () => {
    const union = { properties: { name: { type: ["string", "null"] } } };
    const results = checkSdkCompat(
      write("sdk-union-before.json", union),
      write("sdk-union-after.json", union),
    );
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("an SDK property type that is not a string or string array fails closed", () => {
    const results = checkSdkCompat(
      write("sdk-bad-type.json", { properties: { name: { type: 42 } } }),
      "scripts/fixtures/sdk-v1.json",
    );
    expect(results.some((r) => !r.ok && r.message.includes('property "name" type is not a string or string array'))).toBe(true);
  });
});