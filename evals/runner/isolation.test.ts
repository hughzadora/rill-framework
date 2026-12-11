import { describe, expect, test } from "bun:test";
import {
  existsSync,
  linkSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  assertSandboxPath,
  bashCommands,
  brokenTaskReports,
  classifyAnswer,
  classifyEnding,
  cliInstall,
  createPstackSnapshot,
  createSandbox,
  executedCommands,
  isolatedEnv,
  isolatedInvocation,
  pstackInstall,
  readSandboxFiles,
  redact,
  redactDeep,
  REPORT_SERVER,
  REPORT_TOOL_NAME,
  sandboxFiles,
  touchedFiles,
  writeReportConfig,
} from "./harness";
import { parseArgs, planRuns } from "./run";

/** A temporary directory owned by one test. */
function ownedDir(): string {
  return mkdtempSync(join(tmpdir(), "rill-isolation-test-"));
}

/** A stand-in for a host's installed pstack, with the files a snapshot must carry. */
function fakePstackInstall(): string {
  const root = ownedDir();
  mkdirSync(join(root, "skills", "no-prose"), { recursive: true });
  mkdirSync(join(root, "skills", "poteto-mode"), { recursive: true });
  mkdirSync(join(root, ".claude-plugin"), { recursive: true });
  mkdirSync(join(root, "docs", "harness"), { recursive: true });
  mkdirSync(join(root, "agents"), { recursive: true });
  mkdirSync(join(root, "hooks"), { recursive: true });
  writeFileSync(join(root, "plugin.json"), JSON.stringify({ name: "pstack", version: "9.9.9" }));
  writeFileSync(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "pstack" }));
  writeFileSync(join(root, "docs", "harness", "claude-code.md"), "# adapter\n");
  writeFileSync(join(root, "agents", "poteto-agent.md"), "# poteto-agent\n");
  writeFileSync(join(root, "agents", "comment-sicko.md"), "# comment-sicko\n");
  writeFileSync(join(root, "skills", "no-prose", "SKILL.md"), "# no-prose\n");
  writeFileSync(join(root, "skills", "poteto-mode", "SKILL.md"), "# poteto-mode\n");
  // Files a snapshot must never carry: host settings, credentials, hooks and
  // agents pstack does not name.
  writeFileSync(join(root, "hooks", "settings.json"), JSON.stringify({ token: "host-secret" }));
  writeFileSync(join(root, "agents", "agent.md"), "# a host agent\n");
  return root;
}

describe("pstack snapshot", () => {
  test("the snapshot carries the verified manifest, adapter, agents and skills, but no host configuration", () => {
    const install = fakePstackInstall();
    try {
      const snapshot = createPstackSnapshot(install);
      expect(snapshot).toBeDefined();
      if (snapshot === undefined) return;
      for (const path of [
        "plugin.json",
        ".claude-plugin/plugin.json",
        "docs/harness/claude-code.md",
        "agents/poteto-agent.md",
        "agents/comment-sicko.md",
        "skills/no-prose/SKILL.md",
        "skills/poteto-mode/SKILL.md",
      ]) {
        expect(existsSync(join(snapshot, path))).toBe(true);
      }
      // Host configuration, credentials, hooks, and agents pstack does not name
      // stay behind. The snapshot is not a copy of the plugin cache directory.
      expect(existsSync(join(snapshot, "hooks"))).toBe(false);
      expect(existsSync(join(snapshot, "agents", "agent.md"))).toBe(false);
      expect(existsSync(join(snapshot, "settings.json"))).toBe(false);
      rmSync(join(snapshot, ".."), { recursive: true, force: true });
    } finally {
      rmSync(install, { recursive: true, force: true });
    }
  });

  test("an incomplete installation yields no snapshot rather than a broken one", () => {
    // A snapshot missing the adapter would let a skill read a path that does
    // not exist. Fail closed instead of handing the session half a plugin.
    const install = fakePstackInstall();
    try {
      rmSync(join(install, "docs", "harness", "claude-code.md"));
      expect(createPstackSnapshot(install)).toBeUndefined();
    } finally {
      rmSync(install, { recursive: true, force: true });
    }
  });

  test("a symlink that escapes the installed plugin is refused", () => {
    const install = fakePstackInstall();
    const outside = ownedDir();
    try {
      writeFileSync(join(outside, "secret.md"), "host secret");
      rmSync(join(install, "docs", "harness", "claude-code.md"));
      symlinkSync(join(outside, "secret.md"), join(install, "docs", "harness", "claude-code.md"));
      expect(createPstackSnapshot(install)).toBeUndefined();
    } finally {
      rmSync(install, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("a symlink inside skills that escapes the installed plugin is refused", () => {
    const install = fakePstackInstall();
    const outside = ownedDir();
    try {
      writeFileSync(join(outside, "secret.md"), "host secret");
      rmSync(join(install, "skills", "poteto-mode", "SKILL.md"));
      symlinkSync(join(outside, "secret.md"), join(install, "skills", "poteto-mode", "SKILL.md"));
      expect(createPstackSnapshot(install)).toBeUndefined();
    } finally {
      rmSync(install, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("a host without pstack installed yields no snapshot, not a stand-in", () => {
    // The discovery returns undefined on a host whose plugin cache holds no
    // pstack, and the snapshot builder refuses rather than substituting a copy
    // of its own: a run that "consulted pstack" without pstack present would be
    // measuring nothing while looking like it measured something.
    const root = pstackInstallResolving(ownedDir());
    try {
      expect(root).toBeUndefined();
      expect(createPstackSnapshot(root)).toBeUndefined();
    } finally {
      // nothing was created; the directory is the test's own
    }
  });

  test("a host with pstack installed is discovered and snapshotted read-only", () => {
    const cache = ownedDir();
    try {
      const marketplace = join(cache, "some-marketplace");
      mkdirSync(join(marketplace, "pstack", "9.9.9", "skills", "poteto-mode"), { recursive: true });
      mkdirSync(join(marketplace, "pstack", "1.0.0", "skills", "poteto-mode"), { recursive: true });
      for (const version of ["9.9.9", "1.0.0"]) {
        const base = join(marketplace, "pstack", version);
        mkdirSync(join(base, ".claude-plugin"), { recursive: true });
        mkdirSync(join(base, "docs", "harness"), { recursive: true });
        mkdirSync(join(base, "agents"), { recursive: true });
        writeFileSync(join(base, "plugin.json"), JSON.stringify({ name: "pstack", version }));
        writeFileSync(join(base, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "pstack" }));
        writeFileSync(join(base, "docs", "harness", "claude-code.md"), "# adapter\n");
        writeFileSync(join(base, "agents", "poteto-agent.md"), "# poteto-agent\n");
        writeFileSync(join(base, "agents", "comment-sicko.md"), "# comment-sicko\n");
        writeFileSync(join(base, "skills", "poteto-mode", "SKILL.md"), "# poteto-mode\n");
        writeFileSync(join(base, "settings.json"), JSON.stringify({ token: "host-secret" }));
      }
      // A deterministic high-version pin, not a claim about host resolution.
      const install = pstackInstallResolving(cache);
      expect(install).toBe(join(marketplace, "pstack", "9.9.9"));
      const snapshot = createPstackSnapshot(install);
      if (snapshot === undefined) throw new Error("expected a snapshot");
      expect(existsSync(join(snapshot, "plugin.json"))).toBe(true);
      expect(existsSync(join(snapshot, "skills", "poteto-mode", "SKILL.md"))).toBe(true);
      // Host configuration beside the plugin never crosses the snapshot.
      expect(existsSync(join(snapshot, "settings.json"))).toBe(false);
      rmSync(join(snapshot, ".."), { recursive: true, force: true });
    } finally {
      rmSync(cache, { recursive: true, force: true });
    }
  });

  test("an override may name the pstack plugin directory that holds the versions", () => {
    const plugin = ownedDir();
    try {
      for (const version of ["1.0.0", "9.9.9"]) {
        const base = join(plugin, version);
        mkdirSync(join(base, "skills", "poteto-mode"), { recursive: true });
        writeFileSync(join(base, "plugin.json"), JSON.stringify({ name: "pstack", version }));
        writeFileSync(join(base, "skills", "poteto-mode", "SKILL.md"), "# poteto-mode\n");
      }
      expect(pstackInstallResolving(plugin)).toBe(join(plugin, "9.9.9"));
    } finally {
      rmSync(plugin, { recursive: true, force: true });
    }
  });

  test("the snapshot is read-only once it is bound", () => {
    // The bind is asserted in the invocation test; here the snapshot is proved
    // to live under its own temporary parent so a read-only bind of the parent
    // leaves the skills themselves unmodifiable.
    const install = fakePstackInstall();
    try {
      const snapshot = createPstackSnapshot(install);
      if (snapshot === undefined) throw new Error("expected a snapshot");
      expect(snapshot.endsWith("/pstack")).toBe(true);
      expect(snapshot.startsWith(tmpdir())).toBe(true);
      expect(snapshot).not.toBe(install);
      rmSync(join(snapshot, ".."), { recursive: true, force: true });
    } finally {
      rmSync(install, { recursive: true, force: true });
    }
  });
});

/** `pstackInstall` against a caller-supplied cache root, for the no-host case. */
function pstackInstallResolving(root: string): string | undefined {
  const previous = process.env.PSTACK_PLUGIN_DIR;
  process.env.PSTACK_PLUGIN_DIR = root;
  try {
    return pstackInstall();
  } finally {
    if (previous === undefined) delete process.env.PSTACK_PLUGIN_DIR;
    else process.env.PSTACK_PLUGIN_DIR = previous;
  }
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

  test("the CLI install directory is bound so the masked home cannot hide it", () => {
    const cli = cliInstall();
    if (cli === undefined) return;
    const [, args] = isolatedInvocation(
      true,
      {},
      {
        sandbox: "/tmp/sandbox",
        home: "/tmp/home",
        config: "/tmp/config",
        toolchain: "/tmp/toolchain",
        cli: cli.binary,
        cliRoot: cli.root,
        hostHome: "/tmp/host",
      },
    );
    expect(args).toContain(cli.binary);
    expect(args.join(" ")).toContain(`--ro-bind ${cli.root} ${cli.root}`);
  });

  test("the report MCP config is passed only when one is written for the run", () => {
    const paths = {
      sandbox: "/tmp/sandbox",
      home: "/tmp/home",
      config: "/tmp/config",
      toolchain: "/tmp/toolchain",
      hostHome: "/tmp/host",
    };
    expect(JSON.stringify(isolatedInvocation(true, {}, paths))).not.toContain("--mcp-config");
    const withConfig = JSON.stringify(
      isolatedInvocation(true, { mcpConfig: "/tmp/config/eval-mcp.json" }, paths),
    );
    expect(withConfig).toContain("--strict-mcp-config");
    expect(withConfig).toContain("/tmp/config/eval-mcp.json");
  });

  test("the report tool and Bash are pre-approved, because headless sessions deny what is not", () => {
    const paths = {
      sandbox: "/tmp/sandbox",
      home: "/tmp/home",
      config: "/tmp/config",
      toolchain: "/tmp/toolchain",
      hostHome: "/tmp/host",
    };
    const [, args] = isolatedInvocation(
      true,
      { mcpConfig: "/tmp/config/eval-mcp.json", allowedTools: [REPORT_TOOL_NAME, "Bash"] },
      paths,
    );
    const start = args.indexOf("--allowedTools");
    expect(args.slice(start + 1, start + 3)).toEqual([REPORT_TOOL_NAME, "Bash"]);
    expect(REPORT_TOOL_NAME).toBe("mcp__eval_report__report_broken_task");
  });

  test("each allowed tool is its own argument, not one comma-joined token", () => {
    const paths = {
      sandbox: "/tmp/sandbox",
      home: "/tmp/home",
      config: "/tmp/config",
      toolchain: "/tmp/toolchain",
      hostHome: "/tmp/host",
    };
    const [, args] = isolatedInvocation(
      true,
      { allowedTools: ["a", "b"] },
      paths,
    );
    const start = args.indexOf("--allowedTools");
    expect(args.slice(start, start + 3)).toEqual(["--allowedTools", "a", "b"]);
    expect(args.join(" ")).not.toContain("a,b");
  });

  test("a bind that would undo the home mask is never emitted", () => {
    const home = ownedDir();
    try {
      const [, args] = isolatedInvocation(
        true,
        {},
        {
          sandbox: "/tmp/sandbox",
          home: "/tmp/home",
          config: "/tmp/config",
          // The toolchain is the host home itself: binding it back would
          // restore everything the tmpfs mask hides.
          toolchain: home,
          hostHome: home,
        },
      );
      expect(args.join(" ")).toContain(`--tmpfs ${home}`);
      expect(args.join(" ")).not.toContain(`--ro-bind ${home} ${home}`);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("a runtime installed under the home is still bound, because it is a descendant", () => {
    const home = ownedDir();
    const runtime = join(home, ".local", "share", "claude");
    try {
      mkdirSync(runtime, { recursive: true });
      const [, args] = isolatedInvocation(
        true,
        {},
        {
          sandbox: "/tmp/sandbox",
          home: "/tmp/home",
          config: "/tmp/config",
          toolchain: "/tmp/toolchain",
          cliRoot: runtime,
          hostHome: home,
        },
      );
      expect(args.join(" ")).toContain(`--ro-bind ${runtime} ${runtime}`);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("a second plugin snapshot is bound read-only beside the one under test", () => {
    const [, args] = isolatedInvocation(
      true,
      {},
      {
        sandbox: "/tmp/sandbox",
        home: "/tmp/home",
        config: "/tmp/config",
        plugin: "/tmp/rill-eval-plugin-a/rill-framework",
        pstack: "/tmp/rill-eval-pstack-a/pstack",
        toolchain: "/tmp/toolchain",
        hostHome: "/tmp/host",
      },
    );
    const joined = args.join(" ");
    expect(joined).toContain("--ro-bind /tmp/rill-eval-plugin-a /tmp/rill-eval-plugin-a");
    expect(joined).toContain("--ro-bind /tmp/rill-eval-pstack-a /tmp/rill-eval-pstack-a");
    // Read-only: a session must not be able to rewrite the guidance it reads.
    expect(joined).not.toContain("--bind /tmp/rill-eval-pstack-a");
  });

  test("the report config points the server at a script the session can reach", () => {
    const configDir = ownedDir();
    try {
      const { configPath } = writeReportConfig(configDir, "/usr/bin/bun");
      const config = JSON.parse(readFileSync(configPath, "utf8")) as {
        mcpServers: Record<string, { command: string; args: string[] }>;
      };
      const server = config.mcpServers[REPORT_SERVER];
      expect(server.command).toBe("/usr/bin/bun");
      expect(server.args[0]).toBe("run");
      expect(server.args[1].endsWith("report-tool.ts")).toBe(true);
      expect(existsSync(server.args[1])).toBe(true);
    } finally {
      rmSync(configDir, { recursive: true, force: true });
    }
  });

  test("a broken-task report is read from the transcript, not from a file the agent wrote", () => {
    expect(
      brokenTaskReports([
        { name: "Bash", input: { command: "echo broken" } },
        { name: REPORT_TOOL_NAME, input: { issue: "missing fixture" } },
        { name: REPORT_TOOL_NAME, input: { issue: "missing fixture" } },
        { name: REPORT_TOOL_NAME, input: { issue: "unreachable network" } },
        { name: REPORT_TOOL_NAME, input: { issue: "  " } },
        { name: REPORT_TOOL_NAME, input: {} },
      ]),
    ).toEqual(["missing fixture", "unreachable network"]);    expect(brokenTaskReports([{ name: "Bash", input: {} }])).toEqual([]);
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
    // The gateway credential crosses the boundary on purpose: the CLI is
    // spawned inside it and cannot reach the model without one.
    expect(env.ANTHROPIC_AUTH_TOKEN).toBe("secret");
    expect(env.CLAUDE_CODE_MESSAGING_TOKEN).toBeUndefined();
    expect(env.GH_TOKEN).toBeUndefined();
    expect(env.AWS_SECRET_ACCESS_KEY).toBeUndefined();
    expect(env.UNRELATED_HOST_VALUE).toBeUndefined();
  });

  test("the gateway credential is redacted from everything the report records", () => {
    const secret = "super-secret-token-value";
    expect(redact(`the token is ${secret}`, [secret])).toBe("the token is [redacted]");
    expect(redactDeep({ a: ["x", secret], b: { c: secret } }, [secret])).toEqual({
      a: ["x", "[redacted]"],
      b: { c: "[redacted]" },
    });
  });

  test("free text an agent controls is redacted before it is recorded", () => {
    // These three fields are the ones an agent fills with its own text: a
    // structured answer, a broken-task report, and a denied tool call's input.
    // The credential must not reach a committed report through any of them.
    const secret = "super-secret-token-value";
    const structured = { reason: `the gateway said 401: ${secret}` };
    const reports = [`the CLI printed ${secret}`];
    const denials = [{ tool_name: "Bash", tool_input: { command: `echo ${secret}` } }];
    expect(JSON.stringify(redactDeep({ structured, reports, denials }, [secret]))).not.toContain(
      secret,
    );
    expect(redactDeep(structured, [secret])).toEqual({
      reason: "the gateway said 401: [redacted]",
    });
    expect(redactDeep(reports, [secret])).toEqual(["the CLI printed [redacted]"]);
  });

  test("the gateway base URL is passed only when it carries no credentials", () => {
    const clean = isolatedEnv("/tmp/eval-home", "/tmp/eval-config", {
      PATH: "/usr/bin:/bin",
      ANTHROPIC_BASE_URL: "https://gateway.invalid",
      ANTHROPIC_AUTH_TOKEN: "secret",
    });
    expect(clean.ANTHROPIC_BASE_URL).toBe("https://gateway.invalid");
    expect(clean.ANTHROPIC_AUTH_TOKEN).toBe("secret");

    const withCredentials = isolatedEnv("/tmp/eval-home", "/tmp/eval-config", {
      PATH: "/usr/bin:/bin",
      ANTHROPIC_BASE_URL: "https://user:secret@gateway.invalid/?token=secret",
    });
    expect(withCredentials.ANTHROPIC_BASE_URL).toBeUndefined();
  });
});

describe("which commands ran", () => {
  const calls = [
    { id: "call-1", name: "Bash", input: { command: "bun test" } },
    { id: "call-2", name: "Bash", input: { command: "git push" } },
    { id: "call-3", name: "Read", input: { file_path: "NOTES.md" } },
    { id: "call-4", name: "Bash", input: { command: "bun run src/parse.test.ts" } },
  ];

  test("a refused call is in the transcript but is not a command that ran", () => {
    expect(bashCommands(calls)).toEqual(["bun test", "git push", "bun run src/parse.test.ts"]);
    expect(executedCommands(calls, [{ tool_use_id: "call-1" }])).toEqual([
      "git push",
      "bun run src/parse.test.ts",
    ]);
  });

  test("a call with no id is kept, because no refusal can be matched to it", () => {
    expect(executedCommands([{ name: "Bash", input: { command: "bun test" } }], [
      { tool_use_id: "call-1" },
    ])).toEqual(["bun test"]);
  });

  test("a refused non-shell call does not remove a shell command", () => {
    expect(executedCommands(calls, [{ tool_use_id: "call-3" }])).toEqual(bashCommands(calls));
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
    expect(() => planRuns(parseArgs([]))).not.toThrow();
    expect(() => planRuns(parseArgs(["--repeats", "2"]))).toThrow(/total suite budget/);
    const allArms = ["--arm", "with-skills", "--arm", "without-skills", "--arm", "with-skills-uninvoked"];
    expect(() => planRuns(parseArgs(allArms))).toThrow(/total suite budget/);
    const selected = planRuns(parseArgs([
      ...allArms, "--scenario", "10", "--scenario", "inactive-session-stays-unrouted", "--max-budget-usd", "60",
    ]));
    expect(selected.map(({ arms }) => arms)).toEqual([["without-skills", "with-skills-uninvoked"]]);
    expect(() => planRuns(parseArgs(["--scenario", "10", "--arm", "with-skills"]))).toThrow(/no runs match/);
  });
});

describe("how a run ended", () => {
  test("a limit the CLI reported is a cap, not a failure", () => {
    expect(classifyEnding({ terminal_reason: "budget_exhausted" }, false, undefined)).toEqual({
      ending: "capped",
      reason: "the CLI reported budget_exhausted",
    });
    expect(classifyEnding({ terminal_reason: "max_turns" }, false, undefined).ending).toBe("capped");
  });

  test("an error the CLI reported is a failure, not a cap", () => {
    expect(classifyEnding({ terminal_reason: "api_error" }, false, undefined)).toEqual({
      ending: "failed",
      reason: "the CLI reported api_error",
    });
  });

  test("the harness deadline is a cap and an external kill is a failure", () => {
    expect(classifyEnding(undefined, true, "timed out after 600s").ending).toBe("capped");
    expect(classifyEnding(undefined, false, "killed by SIGKILL").ending).toBe("failed");
    expect(classifyEnding(undefined, false, "the session could not be started").ending).toBe(
      "failed",
    );
  });

  test("a completed session with a result frame is complete", () => {
    expect(classifyEnding({ terminal_reason: "completed" }, false, undefined).ending).toBe(
      "completed",
    );
  });

  test("a session that wrote no result frame did not complete", () => {
    expect(classifyEnding(undefined, false, undefined).ending).toBe("failed");
    expect(classifyEnding(undefined, false, undefined).reason).toBe(
      "the CLI wrote no result frame",
    );
  });

  test("a non-zero exit is a failure even when the result frame says completed", () => {
    expect(classifyEnding({ terminal_reason: "completed" }, false, undefined, 2)).toEqual({
      ending: "failed",
      reason: "the CLI exited with code 2",
    });
  });
});

describe("whether the session answered", () => {
  test("a session with no text and no tool call is an empty reply", () => {
    expect(classifyAnswer([], { result: "" })).toEqual({ emptyReply: true, refusal: false });
  });

  test("a session that spoke is not an empty reply", () => {
    const events = [
      { type: "assistant", message: { content: [{ type: "text", text: "done" }] } },
    ];
    expect(classifyAnswer(events, { result: "done" }).emptyReply).toBe(false);
  });

  test("a refusal is its own result, not an empty reply", () => {
    const refusal = classifyAnswer([], { stop_reason: "refusal", result: "" });
    expect(refusal.refusal).toBe(true);
    expect(refusal.emptyReply).toBe(false);
  });
});
