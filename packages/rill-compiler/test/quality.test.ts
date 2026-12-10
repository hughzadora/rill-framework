/**
 * Tests for the packaged quality runner.
 *
 * The compatibility classification itself is exercised by the Framework's
 * suite against this same module. These tests prove the shipped interface:
 * bundled assets resolve, invalid configs fail closed, scanner output shapes
 * that look clean but are not are rejected, and the CLI exits nonzero.
 */
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import {
  DEFAULT_RULES_CONFIG,
  RULES,
  SEMGREP_VERSION,
  checkRepository,
  interpretScan,
  readRuleIds,
  scan,
  sourceFiles,
} from "../src/quality/rules";
import { checkQualityContracts, readQualityContractConfig } from "../src/quality/contracts";

const PACKAGE_ROOT = resolve(import.meta.dir, "..");
const BIN = join(PACKAGE_ROOT, "bin", "rill-quality.ts");
const TARGET = "src/clean.ts";

/**
 * Enumeration tests need a real Git work tree. Skip them honestly when Git is
 * absent instead of returning early inside the test, which would read as a pass
 * with zero assertions.
 */
const HAS_GIT = (() => {
  const probe = spawnSync("git", ["--version"], { encoding: "utf8" });
  return !probe.error && probe.status === 0;
})();
const testGit = test.skipIf(!HAS_GIT);
/** Symlink and shell-script fixtures also need a POSIX host. */
const testGitPosix = test.skipIf(!HAS_GIT || process.platform === "win32");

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

/** A fresh Git work tree; the caller removes it. */
function workTree(): { root: string; git: (...args: string[]) => void } {
  const root = mkdtempSync(join(tmpdir(), "rill-quality-tree-"));
  const git = (...args: string[]) => {
    const res = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  };
  try {
    git("init", "--quiet", ".");
    git("config", "user.email", "quality@example.invalid");
    git("config", "user.name", "quality gate");
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
  return { root, git };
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

  test("a root that is not a work tree fails closed instead of falling back to a walk", () => {
    const dir = tempDir();
    try {
      writeFileSync(join(dir, "clean.ts"), "export const ok = 1;\n");
      const results = checkRepository(true, { root: dir });
      expect(
        results.some((r) => !r.ok && r.message.includes("cannot enumerate source files")),
      ).toBe(true);
      expect(results.some((r) => !r.ok && r.message.includes("not a git work tree"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  testGit("a work tree with no source files fails instead of passing", () => {
    const tree = workTree();
    const { root, git } = tree;
    try {
      writeFileSync(join(root, "notes.txt"), "documentation only\n");
      git("add", "-A");
      git("commit", "--quiet", "-m", "tree");
      const results = checkRepository(true, { root, config: DEFAULT_RULES_CONFIG });
      expect(results.some((r) => !r.ok && r.message.includes("no source files found to scan"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("build output and target enumeration", () => {
  testGit("gitignored build output is not a scan target, and its findings do not fail the gate", () => {
    const { root, git } = workTree();
    try {
      mkdirSync(join(root, "src", "routes"), { recursive: true });
      mkdirSync(join(root, "dist", "assets"), { recursive: true });
      writeFileSync(join(root, ".gitignore"), "dist/\n");
      writeFileSync(join(root, "src", "app.ts"), "export const ok = 1;\n");
      // The generated file trips the rules with the exact markers a real
      // generator emits. They are assembled rather than written literally,
      // because this test file is itself scanned by the repository gate and a
      // literal marker here would be a real finding in the Framework's source.
      const disable = ["/*", "eslint", "-", "disable", " */"].join("");
      const nocheck = ["// @ts", "-", "nocheck"].join("");
      const bypass = `export const generated = { id: "/" } as ${["any"].join("")};`;
      writeFileSync(
        join(root, "src", "routes", "routeTree.gen.ts"),
        [disable, "", nocheck, "", bypass, ""].join("\n"),
      );
      // Generated output that trips the same rule, exactly as a real bundle does.
      writeFileSync(
        join(root, "dist", "assets", "bundle.js"),
        "export function ignore(){ try { g(); } catch (e) {} }\n",
      );
      git("add", "-A");
      git("commit", "--quiet", "-m", "tree");

      const listed = sourceFiles(root);
      expect(listed.some((file) => file.endsWith("src/app.ts"))).toBe(true);
      expect(listed.some((file) => file.includes(`${sep}dist${sep}`))).toBe(false);

      // Only the tracked generated file is reported. The gitignored bundle
      // holds the same swallowed catch, and reporting it would be the noise
      // this change removes — so its absence from the findings is the assertion
      // that the build output really is out of scope.
      const results = checkRepository(true, { root, config: DEFAULT_RULES_CONFIG });
      const findings = results.filter((r) => !r.ok);
      expect(findings.length).toBeGreaterThan(0);
      for (const finding of findings) {
        expect(finding.message).toContain("routeTree.gen.ts");
        expect(finding.message).not.toContain("bundle.js");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  testGit("the same tree with the build output tracked reports it as a target", () => {
    const { root, git } = workTree();
    try {
      mkdirSync(join(root, "src"), { recursive: true });
      mkdirSync(join(root, "dist"), { recursive: true });
      writeFileSync(join(root, "src", "app.ts"), "export const ok = 1;\n");
      writeFileSync(join(root, "dist", "bundle.js"), "export const ok = 1;\n");
      git("add", "-A");
      git("commit", "--quiet", "-m", "tree");

      const listed = sourceFiles(root);
      expect(listed.some((file) => file.endsWith("dist/bundle.js"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  testGitPosix("a tracked symbolic link is not a scan target and does not fail the gate", () => {
    const { root, git } = workTree();
    try {
      mkdirSync(join(root, "src"), { recursive: true });
      writeFileSync(join(root, "src", "real.ts"), "export const ok = 1;\n");
      symlinkSync("real.ts", join(root, "src", "alias.ts"));
      git("add", "-A");
      git("commit", "--quiet", "-m", "tree");

      const listed = sourceFiles(root);
      expect(listed.some((file) => file.endsWith("src/real.ts"))).toBe(true);
      expect(listed.some((file) => file.endsWith("src/alias.ts"))).toBe(false);

      // Semgrep refuses a symlink as a scanning root, so targeting the link
      // would fail a clean tree; the gate passes because it never does.
      const results = checkRepository(true, { root, config: DEFAULT_RULES_CONFIG });
      expect(results.every((r) => r.ok)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  testGit("a gitlink is reported instead of silently skipped, and an exclusion waives it", () => {
    const { root, git } = workTree();
    const nested = join(root, "nested");
    try {
      writeFileSync(join(root, "main.ts"), "export const ok = 1;\n");
      mkdirSync(nested);
      const nestedGit = (...args: string[]) => {
        const res = spawnSync("git", args, { cwd: nested, encoding: "utf8" });
        if (res.status !== 0) throw new Error(`nested git ${args.join(" ")} failed: ${res.stderr}`);
      };
      nestedGit("init", "--quiet", ".");
      nestedGit("config", "user.email", "quality@example.invalid");
      nestedGit("config", "user.name", "quality gate");
      writeFileSync(join(nested, "inner.ts"), "export const inner = 1;\n");
      nestedGit("add", "-A");
      nestedGit("commit", "--quiet", "-m", "inner");
      // Git records the nested repository as a gitlink and none of its files.
      git("add", "-A");
      git("commit", "--quiet", "-m", "outer");

      const results = checkRepository(true, { root, config: DEFAULT_RULES_CONFIG });
      expect(results.some((r) => !r.ok && r.message.includes("separate repository"))).toBe(true);
      expect(results.some((r) => !r.ok && r.message.includes("nested"))).toBe(true);

      // Excluding the path records that the separate repository is out of scope.
      const waived = checkRepository(true, { root, config: DEFAULT_RULES_CONFIG, exclude: ["nested"] });
      expect(waived.every((r) => r.ok)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  testGit("an untracked embedded repository is reported too", () => {
    const { root, git } = workTree();
    const nested = join(root, "nested");
    try {
      writeFileSync(join(root, "main.ts"), "export const ok = 1;\n");
      mkdirSync(nested);
      const nestedGit = (...args: string[]) => {
        const res = spawnSync("git", args, { cwd: nested, encoding: "utf8" });
        if (res.status !== 0) throw new Error(`nested git ${args.join(" ")} failed: ${res.stderr}`);
      };
      nestedGit("init", "--quiet", ".");
      nestedGit("config", "user.email", "quality@example.invalid");
      nestedGit("config", "user.name", "quality gate");
      writeFileSync(join(nested, "inner.ts"), "export const inner = 1;\n");
      nestedGit("add", "-A");
      nestedGit("commit", "--quiet", "-m", "inner");
      // Only the outer file is tracked; Git lists the nested repository as a
      // bare `nested/` entry and none of its files.
      git("add", "main.ts");
      git("commit", "--quiet", "-m", "outer");

      const results = checkRepository(true, { root, config: DEFAULT_RULES_CONFIG });
      expect(results.some((r) => !r.ok && r.message.includes("separate repository"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  testGitPosix("a report larger than the inherited stdout buffer is read from its file", () => {
    // The defect: a large-but-valid report overflowed the 1 MB inherited stdout
    // buffer, so the gate reported a scanner that never ran. The fake scanner
    // writes its report only to the `--output` file and nothing to stdout, so a
    // runner that still read stdout would get an empty body and fail; the real
    // runner reads the file and parses every finding.
    const { root, git } = workTree();
    try {
      mkdirSync(join(root, "src"), { recursive: true });
      const target = join(root, "src", "app.ts");
      writeFileSync(target, "export const ok = 1;\n");
      git("add", "-A");
      git("commit", "--quiet", "-m", "tree");

      const marker = join(root, "report-bytes.txt");
      const fake = join(root, "fake-semgrep");
      const count = 3000;
      writeFileSync(
        fake,
        [
          "#!/bin/sh",
          'out=""; prev=""; for arg in "$@"; do if [ "$prev" = "--output" ]; then out="$arg"; fi; prev="$arg"; done',
          "pad=$(printf '%0700d' 0)",
          "{",
          `  printf '{"version":"${SEMGREP_VERSION}","errors":[],"paths":{"scanned":["%s"]},"skipped_rules":[],"results":[' "${target}"`,
          "  i=0",
          `  while [ $i -lt ${count} ]; do`,
          "    [ $i -gt 0 ] && printf ','",
          `    printf '{"check_id":"x.rill-no-swallowed-error","path":"%s","start":{"line":1},"extra":{"message":"%s"}}' "${target}" "$pad"`,
          "    i=$((i+1))",
          "  done",
          "  printf ']}'",
          '} > "$out"',
          `wc -c < "$out" > "${marker}"`,
          "exit 1",
          "",
        ].join("\n"),
      );
      chmodSync(fake, 0o755);

      const outcome = scan(sourceFiles(root), { root, command: fake, config: DEFAULT_RULES_CONFIG });
      expect(outcome.error).toBeUndefined();
      expect(outcome.findings.length).toBe(count);
      // Prove the scenario: the report really did exceed the 1 MB pipe cap.
      expect(Number(readFileSync(marker, "utf8").trim())).toBeGreaterThan(1024 * 1024);
    } finally {
      rmSync(root, { recursive: true, force: true });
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
