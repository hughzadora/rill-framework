import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  CONFIG,
  RULES,
  annotatedFindings,
  annotatedRules,
  checkFixtures,
  checkRepository,
  interpretScan,
  readRuleIds,
  scan,
  semgrepAvailable,
  sourceFiles,
} from "./rules";

const ROOT = resolve(import.meta.dir, "..");
const TARGET = "scripts/rules/fixtures/negative.ts";
const POSITIVE = "scripts/rules/fixtures/positive.ts";

const body = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    version: "1.188.0",
    results: [],
    errors: [],
    paths: { scanned: [TARGET] },
    skipped_rules: [],
    ...overrides,
  });

const finding = (overrides: Record<string, unknown> = {}) => ({
  check_id: "scripts.rules.rill-no-swallowed-error",
  path: TARGET,
  start: { line: 1 },
  extra: { message: "swallowed error" },
  ...overrides,
});

describe("Semgrep result interpretation", () => {
  test("exit 0 with no findings and an empty error list is the only clean shape", () => {
    const outcome = interpretScan(0, body(), "", [TARGET]);
    expect(outcome.error).toBeUndefined();
    expect(outcome.findings).toEqual([]);
  });

  test("exit 1 with findings is clean because --error makes findings exit nonzero", () => {
    const outcome = interpretScan(1, body({ results: [finding()] }), "", [TARGET]);
    expect(outcome.error).toBeUndefined();
    expect(outcome.findings).toEqual([
      { rule: "rill-no-swallowed-error", path: TARGET, line: 1, message: "swallowed error" },
    ]);
  });

  test("exit 0 with findings is a contradiction, not a pass", () => {
    const outcome = interpretScan(0, body({ results: [finding()] }), "", [TARGET]);
    expect(outcome.error).toContain("contradict");
  });

  test("exit 1 with no findings is a contradiction, not a pass", () => {
    const outcome = interpretScan(1, body(), "", [TARGET]);
    expect(outcome.error).toContain("contradict");
  });

  test("a scanner version that differs from the pin fails closed", () => {
    const outcome = interpretScan(0, body({ version: "1.189.0" }), "", [TARGET]);
    expect(outcome.error).toContain("pinned 1.188.0");
  });

  test("a nonzero scanner status with valid JSON is an error", () => {
    const outcome = interpretScan(
      7,
      body({ errors: [{ code: 7, message: "invalid configuration" }] }),
      "",
      [TARGET],
    );
    expect(outcome.error).toContain("invalid configuration");
  });

  test("a nonempty errors array fails even when the process exits 0", () => {
    const outcome = interpretScan(
      0,
      body({ errors: [{ code: 3, message: "Syntax error at line 1" }] }),
      "",
      [TARGET],
    );
    expect(outcome.error).toContain("1 error(s)");
    expect(outcome.error).toContain("Syntax error");
  });

  test("an empty scanned scope fails instead of passing", () => {
    const outcome = interpretScan(0, body({ paths: { scanned: [] } }), "", [TARGET]);
    expect(outcome.error).toContain("scanned no files");
  });

  test("a target that was not actually scanned fails", () => {
    const outcome = interpretScan(
      0,
      body({ paths: { scanned: ["scripts/rules/fixtures/positive.ts"] } }),
      "",
      [TARGET],
    );
    expect(outcome.error).toContain("was not scanned");
  });

  test("a skipped rule fails because coverage is incomplete", () => {
    const outcome = interpretScan(0, body({ skipped_rules: ["rill-no-fake-success"] }), "", [TARGET]);
    expect(outcome.error).toContain("skipped 1 rule");
  });

  test("a skipped file fails because coverage is incomplete", () => {
    const outcome = interpretScan(
      0,
      body({ paths: { scanned: [TARGET], skipped: [{ path: TARGET, reason: "too large" }] } }),
      "",
      [TARGET],
    );
    expect(outcome.error).toContain("skipped 1 file");
  });

  test("invalid JSON fails", () => {
    const outcome = interpretScan(0, "not json", "", [TARGET]);
    expect(outcome.error).toContain("no JSON");
  });

  test("malformed JSON fails", () => {
    const outcome = interpretScan(0, "{", "", [TARGET]);
    expect(outcome.error).toContain("parse failed");
  });

  test("a missing results array fails", () => {
    const outcome = interpretScan(
      0,
      JSON.stringify({ version: "1.188.0", errors: [], paths: { scanned: [TARGET] } }),
      "",
      [TARGET],
    );
    expect(outcome.error).toContain("no results array");
  });

  test("a missing skipped_rules array fails", () => {
    const outcome = interpretScan(0, body({ skipped_rules: undefined }), "", [TARGET]);
    expect(outcome.error).toContain("no skipped_rules array");
  });

  test("a directory target fails instead of accepting any scanned descendant", () => {
    const outcome = interpretScan(0, body(), "", ["scripts"]);
    expect(outcome.error).toContain("must be a regular file");
  });

  test("a result without a rule id fails", () => {
    const outcome = interpretScan(1, body({ results: [finding({ check_id: undefined })] }), "", [TARGET]);
    expect(outcome.error).toContain("no check_id");
  });

  test("a result without a positive line fails", () => {
    const outcome = interpretScan(1, body({ results: [finding({ start: { line: 0 } })] }), "", [TARGET]);
    expect(outcome.error).toContain("positive start.line");
  });

  test("a process that did not run fails", () => {
    const outcome = interpretScan(null, "", "spawn semgrep ENOENT", [TARGET]);
    expect(outcome.error).toContain("did not run");
  });
});

describe("real Semgrep behavior", () => {
  let temp = "";

  beforeAll(() => {
    temp = mkdtempSync(join(tmpdir(), "rill-rules-"));
  });

  afterAll(() => {
    rmSync(temp, { recursive: true, force: true });
  });

  const available = semgrepAvailable();

  test("a clean target scans with no findings and no error", () => {
    const outcome = scan([TARGET]);
    if (!available) {
      expect(outcome.error).toBeDefined();
      return;
    }
    expect(outcome.error).toBeUndefined();
    expect(outcome.findings).toEqual([]);
  });

  test("a real finding exits nonzero, is parsed, and is not treated as a scanner error", () => {
    const outcome = scan([POSITIVE]);
    if (!available) {
      expect(outcome.error).toBeDefined();
      return;
    }
    expect(outcome.error).toBeUndefined();
    expect(outcome.findings.length).toBeGreaterThan(0);
  });

  test("a syntax error is a partial scan and fails closed", () => {
    const broken = join(temp, "broken.ts");
    writeFileSync(broken, "export function broken( {\n");
    const outcome = scan([broken]);
    if (!available) {
      expect(outcome.error).toBeDefined();
      return;
    }
    expect(outcome.error).toBeDefined();
    expect(outcome.error).toContain("error(s)");
  });

  test("a missing target fails closed", () => {
    const outcome = scan([join(temp, "missing.ts")]);
    if (!available) {
      expect(outcome.error).toBeDefined();
      return;
    }
    expect(outcome.error).toBeDefined();
  });

  test("an invalid configuration fails closed", () => {
    const outcome = scan([TARGET], { config: join(temp, "missing.yaml") });
    if (!available) {
      expect(outcome.error).toBeDefined();
      return;
    }
    expect(outcome.error).toBeDefined();
  });
});

describe("anti-bypass rule fixtures", () => {
  const available = semgrepAvailable();

  test("every rule has a true-positive fixture at its annotated line and no legitimate negative fires", () => {
    const results = checkFixtures(available);
    if (!available) {
      // The gate fails closed rather than passing: a missing scanner is an error.
      expect(results.some((r) => !r.ok && r.message.includes("semgrep is not installed"))).toBe(true);
      return;
    }
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("parses ruleid annotations with their exact lines", () => {
    const text = "x(); // ruleid: rill-no-swallowed-error\n// ruleid: rill-no-test-weakening\n";
    expect(annotatedFindings(text)).toEqual([
      { rule: "rill-no-swallowed-error", line: 1 },
      { rule: "rill-no-test-weakening", line: 2 },
    ]);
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

  test("a missing scanner is reported as a failure by both entry points", () => {
    expect(checkRepository(false).some((r) => !r.ok && r.message.includes("semgrep is not installed"))).toBe(true);
    expect(checkFixtures(false).some((r) => !r.ok && r.message.includes("semgrep is not installed"))).toBe(true);
  });

  test("the configured rule ids match the RULES list exactly", () => {
    expect(new Set(readRuleIds(CONFIG))).toEqual(new Set(RULES));
  });

  test("an unfixtured rule added to the config fails the fixture gate", () => {
    const temp = mkdtempSync(join(tmpdir(), "rill-rules-config-"));
    try {
      const config = join(temp, "extra.yaml");
      writeFileSync(
        config,
        `${readFileSync(join(ROOT, CONFIG), "utf8")}\n  - id: rill-extra-unfixtured\n    languages: [typescript]\n    severity: ERROR\n    message: extra\n    patterns:\n      - pattern: NEVER_MATCH_THIS\n`,
      );
      const results = checkFixtures(true, { config });
      expect(results.some((r) => !r.ok && r.message.includes("rule config and RULES disagree"))).toBe(true);
      expect(results.some((r) => !r.ok && r.message.includes("rill-extra-unfixtured"))).toBe(true);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  test("the repository gate rejects a rule config that disagrees with RULES", () => {
    const temp = mkdtempSync(join(tmpdir(), "rill-rules-repo-config-"));
    try {
      const config = join(temp, "extra.yaml");
      writeFileSync(
        config,
        `${readFileSync(join(ROOT, CONFIG), "utf8")}\n  - id: rill-extra-unfixtured\n    languages: [typescript]\n    severity: ERROR\n    message: extra\n    patterns:\n      - pattern: NEVER_MATCH_THIS\n`,
      );
      const results = checkRepository(true, { config });
      expect(results.some((r) => !r.ok && r.message.includes("rule config and RULES disagree"))).toBe(true);
      expect(results.some((r) => !r.ok && r.message.includes("rill-extra-unfixtured"))).toBe(true);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });

  test("source enumeration includes test files Semgrep's default ignore drops", () => {
    const files = sourceFiles(ROOT, ["scripts/rules/fixtures"]);
    expect(files.some((file) => file.endsWith("packages/rill-compiler/test/compiler.test.ts"))).toBe(true);
  });

  test("a scanner that scans only one file fails the repository gate", () => {
    if (process.platform === "win32") return;
    const temp = mkdtempSync(join(tmpdir(), "rill-rules-fake-"));
    try {
      const fake = join(temp, "semgrep");
      // The runner reads the report from the `--output` file rather than from
      // stdout, so the fake honours that flag: it writes a report claiming one
      // scanned file, exactly as the old stdout shape did.
      writeFileSync(
        fake,
        [
          "#!/bin/sh",
          `out=""; prev=""; for arg in "$@"; do if [ "$prev" = "--output" ]; then out="$arg"; fi; prev="$arg"; done`,
          'printf \'%s\' \'{"version":"1.188.0","results":[],"errors":[],"paths":{"scanned":["scripts/rules.ts"]},"skipped_rules":[]}\' > "$out"',
          "exit 0",
          "",
        ].join("\n"),
      );
      chmodSync(fake, 0o755);
      const results = checkRepository(true, { command: fake });
      expect(results.some((r) => !r.ok && r.message.includes("repository scan failed"))).toBe(true);
      expect(results.some((r) => !r.ok && r.message.includes("was not scanned"))).toBe(true);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
  });
});
