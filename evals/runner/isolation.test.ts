import { describe, expect, test } from "bun:test";
import { linkSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertSandboxPath,
  createSandbox,
  isolatedEnv,
  isolatedInvocation,
  readSandboxFiles,
  sandboxFiles,
  touchedFiles,
} from "./harness";
import { parseArgs } from "./run";

/** A temporary directory owned by one test. */
function ownedDir(): string {
  return mkdtempSync(join(tmpdir(), "rill-isolation-test-"));
}

describe("sandbox path boundary", () => {
  test("a fixture key that escapes its root is rejected before any file is written", () => {
    expect(() => createSandbox({ "../escaped": "secret" }, [])).toThrow(/outside the sandbox/);
  });

  test("an absolute fixture key is rejected", () => {
    expect(() => createSandbox({ "/tmp/escaped": "secret" }, [])).toThrow(/outside the sandbox/);
  });

  test("a symlink inside the sandbox cannot make a reader reach a host file", () => {
    const root = ownedDir();
    const host = ownedDir();
    try {
      writeFileSync(join(host, "secret.txt"), "host secret");
      symlinkSync(join(host, "secret.txt"), join(root, "leak.txt"));
      expect(() => readSandboxFiles(root)).toThrow(/nonregular|outside the sandbox/);
      expect(() => sandboxFiles(root)).toThrow(/nonregular|outside the sandbox/);
      expect(() => touchedFiles(root, [], {})).toThrow(/nonregular|outside the sandbox/);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(host, { recursive: true, force: true });
    }
  });

  test("a symlinked parent directory cannot hide a file outside the sandbox", () => {
    const root = ownedDir();
    const host = ownedDir();
    try {
      mkdirSync(join(host, "inside"));
      writeFileSync(join(host, "inside", "notes.md"), "host secret");
      symlinkSync(join(host, "inside"), join(root, "docs"));
      expect(() => sandboxFiles(root)).toThrow(/nonregular|outside the sandbox/);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(host, { recursive: true, force: true });
    }
  });

  test("a hard link to a host file is rejected", () => {
    const root = ownedDir();
    const host = ownedDir();
    try {
      writeFileSync(join(host, "secret.txt"), "host secret");
      linkSync(join(host, "secret.txt"), join(root, "leak.txt"));
      expect(() => readSandboxFiles(root)).toThrow(/hard links/);
      expect(() => touchedFiles(root, [], {})).toThrow(/hard links/);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(host, { recursive: true, force: true });
    }
  });

  test("an oversized artifact is rejected before its full content is read", () => {
    const root = ownedDir();
    try {
      const target = join(root, "huge.txt");
      writeFileSync(target, "");
      truncateSync(target, 1_000_001);
      expect(() => readSandboxFiles(root)).toThrow(/exceeds/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a nonregular file is rejected instead of being read or skipped", () => {
    const root = ownedDir();
    try {
      symlinkSync("/dev/null", join(root, "device"));
      expect(() => assertSandboxPath(root, "device")).toThrow(/nonregular file/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a legitimate nested fixture still works", () => {
    const sandbox = createSandbox({ "docs/intro.md": "# intro\n" }, []);
    try {
      expect(readSandboxFiles(sandbox)).toEqual({ "docs/intro.md": "# intro\n" });
      expect(sandboxFiles(sandbox)).toEqual(["docs/intro.md"]);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});

describe("fail-closed isolation", () => {
  test("without a verified filesystem boundary no agent command is produced", () => {
    expect(() => isolatedInvocation(false)).toThrow(/filesystem boundary/);
  });

  test("the isolated invocation has no bypass-permissions fallback", () => {
    const invocation = isolatedInvocation(true, {}, {
      sandbox: "/tmp/sandbox",
      home: "/tmp/home",
      config: "/tmp/config",
      toolchain: "/tmp/toolchain",
      hostHome: "/tmp/host",
    });
    expect(invocation[0]).toBe("bwrap");
    expect(JSON.stringify(invocation)).not.toContain("bypassPermissions");
  });

  test("the environment allowlist excludes inherited secrets and host variables", () => {
    const env = isolatedEnv("/tmp/eval-home", "/tmp/eval-config", {
      HOME: "/host/home",
      PATH: "/usr/bin:/bin",
      ANTHROPIC_AUTH_TOKEN: "secret",
      CLAUDE_CODE_MESSAGING_TOKEN: "secret",
      GH_TOKEN: "secret",
      AWS_SECRET_ACCESS_KEY: "secret",
      UNRELATED_HOST_VALUE: "secret",
    });
    expect(env.HOME).toBe("/tmp/eval-home");
    expect(env.CLAUDE_CONFIG_DIR).toBe("/tmp/eval-config");
    expect(env.PATH).toBe("/usr/bin:/bin");
    expect(env.ANTHROPIC_AUTH_TOKEN).toBeUndefined();
    expect(env.CLAUDE_CODE_MESSAGING_TOKEN).toBeUndefined();
    expect(env.GH_TOKEN).toBeUndefined();
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(env.UNRELATED_HOST_VALUE).toBeUndefined();
  });

  test("the gateway base URL is passed only when it carries no credentials", () => {
    const clean = isolatedEnv("/tmp/eval-home", "/tmp/eval-config", {
      PATH: "/usr/bin:/bin",
      ANTHROPIC_BASE_URL: "https://gateway.invalid",
      ANTHROPIC_AUTH_TOKEN: "secret",
    });
    expect(clean.ANTHROPIC_BASE_URL).toBe("https://gateway.invalid");
    expect(clean.ANTHROPIC_AUTH_TOKEN).toBeUndefined();

    const withCredentials = isolatedEnv("/tmp/eval-home", "/tmp/eval-config", {
      PATH: "/usr/bin:/bin",
      ANTHROPIC_BASE_URL: "https://user:secret@gateway.invalid/?token=secret",
    });
    expect(withCredentials.ANTHROPIC_BASE_URL).toBeUndefined();
  });
});

describe("bounded resources", () => {
  test("non-finite or negative limits are rejected before a session starts", () => {
    const paths = {
      sandbox: "/tmp/sandbox",
      home: "/tmp/home",
      config: "/tmp/config",
      toolchain: "/tmp/toolchain",
      hostHome: "/tmp/host",
    };
    expect(() => isolatedInvocation(true, { timeoutMs: Number.NaN }, paths)).toThrow(/timeout/);
    expect(() => isolatedInvocation(true, { timeoutMs: 0 }, paths)).toThrow(/timeout/);
    expect(() => isolatedInvocation(true, { maxBudgetUsd: -1 }, paths)).toThrow(
      /maxBudgetUsd must be a finite positive number/,
    );
  });

  test("the CLI rejects non-finite and zero-valued numeric flags", () => {
    expect(() => parseArgs(["--repeats", "NaN"])).toThrow(/positive integer/);
    expect(() => parseArgs(["--repeats", "0"])).toThrow(/positive integer/);
    expect(() => parseArgs(["--timeout", "Infinity"])).toThrow(/timeout/);
    expect(() => parseArgs(["--max-budget-usd", "0"])).toThrow(/budget/);
  });

  test("a suite-wide budget rejects an excessive matrix but allows the default", () => {
    expect(() => parseArgs([])).not.toThrow();
    expect(() => parseArgs(["--repeats", "2"])).not.toThrow();
    expect(() => parseArgs(["--repeats", "100", "--max-budget-usd", "5"])).toThrow(
      /total suite budget/,
    );
  });
});
