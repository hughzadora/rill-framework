import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import config from "./hooks.json";

let root: string;
let data: string;
let scope: string;
let other: string;
let session: string;
const handler = join(import.meta.dir, "rill-session.mjs");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "rill-hook-"));
  data = join(root, "plugin-data");
  scope = join(root, "authorized worktree");
  other = join(root, "other");
  mkdirSync(scope);
  mkdirSync(other);
  session = randomUUID();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function run(event: string, fields: Record<string, unknown> = {}, payload?: string) {
  const result = spawnSync("node", [handler], {
    input: payload ?? JSON.stringify({ session_id: session, cwd: scope, hook_event_name: event, ...fields }),
    env: { ...process.env, CLAUDE_PLUGIN_DATA: data },
    encoding: "utf8",
  });
  expect(result.error).toBeUndefined();
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  return JSON.parse(result.stdout);
}

const start = (source: string, fields: Record<string, unknown> = {}) =>
  run("SessionStart", { source, ...fields });
const command = (name: string, fields: Record<string, unknown> = {}) =>
  run("UserPromptExpansion", { expansion_type: "slash_command", command_source: "plugin", command_name: name, ...fields });
const activate = () => command("rill-framework:rill");
const stateFile = () => join(data, "sessions", `${session}.json`);

function expectActive(result: ReturnType<typeof run>, event: string) {
  expect(result.hookSpecificOutput.hookEventName).toBe(event);
  expect(result.hookSpecificOutput.additionalContext).toContain(JSON.stringify(scope));
}

describe("Claude Code Rill session hooks", () => {
  test("inactive events and untrusted command sources create no state", () => {
    mkdirSync(join(scope, ".claude"));
    writeFileSync(join(scope, ".claude/settings.json"), JSON.stringify({ pluginConfigs: { options: { opt_in_directory: scope } } }));
    expect(start("startup")).toEqual({});
    expect(start("resume")).toEqual({});
    expect(start("compact")).toEqual({});
    expect(start("fork")).toEqual({});
    expect(command("rill-framework:rill", { command_source: "project" })).toEqual({});
    expect(command("rill-framework:rill", { expansion_type: "other" })).toEqual({});
    expect(command("other:rill")).toEqual({});
    expect(run("UserPromptSubmit", { prompt: "/rill-framework:rill" })).toEqual({});
    expect(run("CwdChanged", { old_cwd: scope, new_cwd: other })).toEqual({});
    expect(existsSync(data)).toBe(false);
  });

  test("explicit activation and resume are idempotent and persist only state", () => {
    expectActive(command("rill-framework:rill", { prompt: "never persist this" }), "UserPromptExpansion");
    expectActive(activate(), "UserPromptExpansion");
    expectActive(start("resume"), "SessionStart");
    expectActive(start("compact"), "SessionStart");
    expect(start("compact")).toEqual(start("compact"));
    expect(JSON.parse(readFileSync(stateFile(), "utf8"))).toEqual({ mode: "explicit", scope });
  });

  test("opt-in requires native authorization for the exact resolved directory", () => {
    const alias = join(root, "authorized alias");
    symlinkSync(scope, alias, "dir");
    expect(command("rill-framework:rill-opt-in", { command_source: "project" })).toEqual({});
    expect(start("startup")).toEqual({});
    expect(command("rill-framework:rill-opt-in").systemMessage).toContain("no argument");
    expect(command("rill-framework:rill-opt-in", { command_args: other }).systemMessage).toContain("no argument");
    expect(start("startup")).toEqual({});
    const accepted = command("rill-framework:rill-opt-in", { cwd: alias, command_args: "" });
    expect(accepted.systemMessage).toContain("saved");
    expect(accepted.hookSpecificOutput).toBeUndefined();
    expect(start("startup", { cwd: other })).toEqual({});
    expect(start("startup", { cwd: root })).toEqual({});
    expect(start("resume")).toEqual({});
    expectActive(start("startup", { cwd: alias }), "SessionStart");
    expectActive(start("compact"), "SessionStart");
    expect(command("rill-framework:rill-stop").hookSpecificOutput.additionalContext).toContain("inactive");
    expect(start("startup")).toEqual({});
    expect(start("resume")).toEqual({});
    const fresh = randomUUID();
    expectActive(start("startup", { session_id: fresh }), "SessionStart");
    expect(command("rill-framework:rill-opt-in", { command_args: "off", session_id: fresh }).systemMessage).toContain("removed");
    expect(start("resume", { session_id: fresh })).toEqual({});
    expect(start("startup", { session_id: randomUUID() })).toEqual({});
    expectActive(activate(), "UserPromptExpansion");
  });

  test("distinct sessions do not inherit state, and a scope change invalidates it", () => {
    const nextSession = randomUUID();
    expectActive(activate(), "UserPromptExpansion");
    expect(start("resume", { session_id: nextSession })).toEqual({});
    expect(start("fork")).toEqual({});
    expect(run("CwdChanged", { old_cwd: scope, new_cwd: other })).toEqual({});
    expect(start("resume", { cwd: other })).toEqual({});
    expect(start("compact")).toEqual({});
    expectActive(activate(), "UserPromptExpansion");
    expect(start("resume", { cwd: other })).toEqual({});
    expect(start("resume")).toEqual({});
  });

  test("ordinary exits keep resume state; clear and logout remove it", () => {
    expectActive(activate(), "UserPromptExpansion");
    for (const reason of ["resume", "prompt_input_exit", "other"]) {
      expect(run("SessionEnd", { reason })).toEqual({});
      expectActive(start("resume"), "SessionStart");
    }
    for (const reason of ["clear", "logout"]) {
      expect(run("SessionEnd", { reason })).toEqual({});
      expect(start("resume")).toEqual({});
      expect(existsSync(stateFile())).toBe(false);
      expectActive(activate(), "UserPromptExpansion");
    }
  });

  test("malformed input, missing paths, corrupt state and failed storage do not inject", () => {
    expect(run("SessionStart", {}, "{bad")).toEqual({});
    expect(run("SessionStart", {}, "null")).toEqual({});
    expect(start("startup", { session_id: "../escape" })).toEqual({});
    expect(start("startup", { cwd: join(root, "missing") })).toEqual({});
    const originalData = data;
    data = "";
    expect(start("startup")).toEqual({});
    data = originalData;
    expectActive(activate(), "UserPromptExpansion");
    writeFileSync(stateFile(), "{bad");
    expect(start("resume")).toEqual({});
    writeFileSync(stateFile(), '{"mode":"explicit"}');
    expect(start("resume")).toEqual({});
    const file = join(root, "not-a-directory");
    writeFileSync(file, "not a directory");
    data = file;
    expect(start("startup")).toEqual({});
    expect(activate().systemMessage).toContain("could not update");
  });

  test("native command wrapper is silent when Node.js is missing", () => {
    const wrapper = config.hooks.SessionStart[0].hooks[0];
    const result = spawnSync("/bin/sh", wrapper.args, { env: { PATH: root }, input: "{}", encoding: "utf8" });
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe("");
  });
});
