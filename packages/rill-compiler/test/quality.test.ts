/**
 * Tests for the packaged quality runner.
 *
 * The compatibility classification itself is exercised by the Framework's
 * suite against this same module. These tests prove the shipped interface:
 * bundled assets resolve, invalid configs fail closed, scanner output shapes
 * that look clean but are not are rejected, and the CLI exits nonzero.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import {
  DEFAULT_RULES_CONFIG,
  RULES,
  SEMGREP_VERSION,
  checkRepository,
  interpretScan,
  readRuleIds,
} from "../src/quality/rules";
import { checkQualityContracts, readQualityContractConfig } from "../src/quality/contracts";

const PACKAGE_ROOT = resolve(import.meta.dir, "..");
const BIN = join(PACKAGE_ROOT, "bin", "rill-quality.ts");
const TARGET = "src/clean.ts";

const body = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    version: SEMGREP_VERSION,
    results: [],
    errors: [],
    paths: { scanned: [TARGET] },
    skipped_rules: [],
    ...overrides,
  });

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "rill-quality-"));
}

describe("bundled assets", () => {
  test("the shipped rule config declares exactly the RULES list", () => {
    expect(existsSync(DEFAULT_RULES_CONFIG)).toBe(true);
    expect(new Set(readRuleIds(DEFAULT_RULES_CONFIG, { root: PACKAGE_ROOT }))).toEqual(new Set(RULES));
  });

  test("the empty oasdiff config ships beside the runner", () => {
    expect(existsSync(join(PACKAGE_ROOT, "quality", "oasdiff-empty.yaml"))).toBe(true);
  });
});

describe("scanner result interpretation", () => {
  test("a scanner version that differs from the pin fails closed", () => {
    const outcome = interpretScan(0, body({ version: "1.189.0" }), "", [TARGET], { root: PACKAGE_ROOT });
    expect(outcome.error).toContain(`pinned ${SEMGREP_VERSION}`);
  });

  test("exit 0 with findings is a contradiction, not a pass", () => {
    const outcome = interpretScan(
      0,
      body({ results: [{ check_id: "x.rill-no-swallowed-error", path: TARGET, start: { line: 1 } }] }),
      "",
      [TARGET],
      { root: PACKAGE_ROOT },
    );
    expect(outcome.error).toContain("contradict");
  });

  test("an empty scanned scope fails instead of passing", () => {
    const outcome = interpretScan(0, body({ paths: { scanned: [] } }), "", [TARGET], { root: PACKAGE_ROOT });
    expect(outcome.error).toContain("scanned no files");
  });

  test("a skipped rule fails because coverage is incomplete", () => {
    const outcome = interpretScan(0, body({ skipped_rules: ["rill-no-floating-promise"] }), "", [TARGET], {
      root: PACKAGE_ROOT,
    });
    expect(outcome.error).toContain("skipped 1 rule");
  });

  test("a target that was not actually scanned fails", () => {
    const dir = tempDir();
    try {
      const target = join(dir, "clean.ts");
      writeFileSync(target, "export const ok = 1;\n");
      const outcome = interpretScan(0, body(), "", [target], { root: dir });
      expect(outcome.error).toContain("was not scanned");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("contract config", () => {
  const write = (dir: string, name: string, content: string): string => {
    const path = join(dir, name);
    writeFileSync(path, content);
    return path;
  };

  test("a missing config file is an error", () => {
    const outcome = readQualityContractConfig("/definitely/missing/contracts.json");
    expect(outcome.error).toContain("unreadable");
  });

  test("malformed JSON is an error", () => {
    const dir = tempDir();
    try {
      const outcome = readQualityContractConfig(write(dir, "bad.json", "{"));
      expect(outcome.error).toContain("unreadable");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("an unknown schema version is an error", () => {
    const dir = tempDir();
    try {
      const outcome = readQualityContractConfig(
        write(dir, "v2.json", JSON.stringify({ schema_version: 2, openapi: { previous: "a", current: "b" } })),
      );
      expect(outcome.error).toContain("schema_version must be 1");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("an unknown boundary is an error rather than a silent skip", () => {
    const dir = tempDir();
    try {
      const outcome = readQualityContractConfig(
        write(dir, "typo.json", JSON.stringify({ schema_version: 1, OpenAPI: { previous: "a", current: "b" } })),
      );
      expect(outcome.error).toContain("unknown keys: OpenAPI");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a boundary without both paths is an error", () => {
    const dir = tempDir();
    try {
      const outcome = readQualityContractConfig(
        write(dir, "half.json", JSON.stringify({ schema_version: 1, sdk: { previous: "a" } })),
      );
      expect(outcome.error).toContain("has no current path");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a config with no boundary is an error", () => {
    const dir = tempDir();
    try {
      const outcome = readQualityContractConfig(write(dir, "empty.json", JSON.stringify({ schema_version: 1 })));
      expect(outcome.error).toContain("declares no openapi, cli, or sdk boundary");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the runner reports a config error instead of running a partial check", () => {
    const dir = tempDir();
    try {
      const path = write(dir, "empty.json", JSON.stringify({ schema_version: 1 }));
      const outcome = checkQualityContracts(path, { root: dir });
      expect(outcome.error).toBeDefined();
      expect(outcome.groups).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("repository gate", () => {
  test("a missing scanner fails closed", () => {
    const dir = tempDir();
    try {
      writeFileSync(join(dir, "clean.ts"), "export const ok = 1;\n");
      const results = checkRepository(false, { root: dir });
      expect(results.some((r) => !r.ok && r.message.includes("semgrep is not installed"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a project with no source files fails instead of passing", () => {
    const dir = tempDir();
    try {
      const results = checkRepository(true, { root: dir });
      expect(results.some((r) => !r.ok && r.message.includes("no source files found"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("packaged CLI", () => {
  test("the rules command exits nonzero when the project has no source files", () => {
    const dir = tempDir();
    try {
      const result = spawnSync(process.execPath, [BIN, "rules", "--root", dir], { encoding: "utf8" });
      expect(result.status).toBe(1);
      expect(`${result.stdout}${result.stderr}`).toContain("FAIL");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("the contracts command exits nonzero for an invalid config", () => {
    const dir = tempDir();
    try {
      const config = join(dir, "bad.json");
      writeFileSync(config, JSON.stringify({ schema_version: 1 }));
      const result = spawnSync(process.execPath, [BIN, "contracts", "--config", config, "--root", dir], {
        encoding: "utf8",
      });
      expect(result.status).toBe(1);
      expect(`${result.stdout}${result.stderr}`).toContain("FAIL");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("an unknown subcommand is a usage error", () => {
    const result = spawnSync(process.execPath, [BIN, "unknown"], { encoding: "utf8" });
    expect(result.status).toBe(2);
  });
});
