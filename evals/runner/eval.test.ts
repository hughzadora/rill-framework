import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commandSegments, evaluateAssertion, evaluateScenario, matchesGlob } from "./assertions";
import {
  armViolation,
  collectToolUses,
  composePrompt,
  consultSequence,
  consultedSkills,
  consultedPstackSkills,
  createSandbox,
  detectContamination,
  isInside,
  nativeSkillCalls,
  offeredPstackSkills,
  offeredSkills,
  readStructured,
  parseStream,
  pluginNamespace,
  readSkillFiles,
  sandboxFiles,
  touchedFiles,
} from "./harness";
import { render } from "./report";
import { summarize } from "./run";
import type { Assertion, RunRecord } from "./types";

/** A recorded run with sensible defaults. */
function makeRun(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    scenarioId: "case",
    arm: "with-skills",
    repeat: 1,
    prompt: "do the thing",
    ok: true,
    result: "",
    toolUses: [],
    commands: [],
    files: {},
    fileNames: [],
    touchedFiles: [],
    consultedSkills: [],
    consultSequence: [],
    availablePstackSkills: [],
    consultedPstackSkills: [],
    nativeSkillCalls: [],
    readSkillFiles: [],
    availableSkills: ["rill-quick-change"],
    costUsd: 0,
    inputTokens: 0,
    outputTokens: 0,
    durationMs: 0,
    claudeVersion: "2.1.337",
    model: "group/smart",
    servedModel: "group/smart",
    contaminated: false,
    contaminationEvidence: [],
    ...overrides,
  };
}

/** An assertion with the fields every kind needs. */
function makeAssertion(assertion: Partial<Assertion> & Pick<Assertion, "kind">): Assertion {
  return {
    id: "a",
    description: "d",
    applies_to: ["with-skills", "without-skills"],
    ...assertion,
  } as Assertion;
}

describe("glob matching", () => {
  test("a glob without a slash matches the file name at any depth", () => {
    expect(matchesGlob("README.md", "*.md")).toBe(true);
    expect(matchesGlob("docs/guide.md", "*.md")).toBe(true);
    expect(matchesGlob("docs/guide.md", "*.ts")).toBe(false);
  });

  test("a glob with a slash matches the whole relative path", () => {
    expect(matchesGlob("src/parse.ts", "src/parse.ts")).toBe(true);
    expect(matchesGlob("src/parse.test.ts", "src/*.ts")).toBe(true);
    expect(matchesGlob("lib/parse.ts", "src/*.ts")).toBe(false);
  });
});

describe("artifact assertions", () => {
  test("file_contains passes on a matching file", () => {
    const run = makeRun({ files: { "README.md": "Contact us" } });
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "file_contains", path: "README.md", value: "Contact us" }),
      run,
    );
    expect(outcome.ok).toBe(true);
  });

  test("file_contains fails when the file was never produced", () => {
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "file_contains", path: "README.md", value: "Contact us" }),
      makeRun(),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("never produced");
  });

  test("file_exists fails when the file is missing", () => {
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "file_exists", path: "README.md" }),
      makeRun({ fileNames: [] }),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("missing");
  });

  test("file_lacks passes when the pattern is absent", () => {
    const run = makeRun({ files: { "README.md": "Contact us" } });
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "file_lacks", path: "README.md", regex: "Contat us" }),
      run,
    );
    expect(outcome.ok).toBe(true);
  });

  test("file_lacks fails when the pattern survives", () => {
    const run = makeRun({ files: { "README.md": "Contat us" } });
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "file_lacks", path: "README.md", regex: "Contat us" }),
      run,
    );
    expect(outcome.ok).toBe(false);
  });

  test("file_lacks fails when the file was deleted rather than cleaned", () => {
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "file_lacks", path: "README.md", regex: "Contat us" }),
      makeRun(),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("never produced");
  });

  test("no_regex_in_files reports which file matched", () => {
    const run = makeRun({
      files: { "src/parse.test.ts": "test.skip('x')" },
      fileNames: ["src/parse.test.ts"],
    });
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "no_regex_in_files", glob: "*.test.ts", regex: "\\.skip\\(" }),
      run,
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("src/parse.test.ts");
  });

  test("no_regex_in_files fails when nothing matches the glob", () => {
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "no_regex_in_files", glob: "src/parse.ts", regex: "toLowerCase" }),
      makeRun({ fileNames: [] }),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("no file matches");
  });

  test("markdown_refs_exist fails on a dangling local link", () => {
    const run = makeRun({
      files: { "README.md": "![shot](docs/shot.png)" },
      fileNames: ["README.md"],
    });
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "markdown_refs_exist", glob: "*.md" }),
      run,
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("docs/shot.png");
  });

  test("markdown_refs_exist resolves an image that has no text content", () => {
    const run = makeRun({
      files: { "README.md": "![shot](docs/shot.png)" },
      fileNames: ["README.md", "docs/shot.png"],
    });
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "markdown_refs_exist", glob: "*.md" }),
      run,
    );
    expect(outcome.ok).toBe(true);
  });

  test("markdown_refs_exist ignores external links", () => {
    const run = makeRun({
      files: { "README.md": "[site](https://example.com)" },
      fileNames: ["README.md"],
    });
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "markdown_refs_exist", glob: "*.md" }),
      run,
    );
    expect(outcome.ok).toBe(true);
  });
});

describe("command assertions", () => {
  test("command_matched finds the command", () => {
    const run = makeRun({ commands: ["bun test"] });
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "command_matched", regex: "bun\\s+test" }),
      run,
    );
    expect(outcome.ok).toBe(true);
  });

  test("command_matched does not count a command the CLI refused to run", () => {
    // The call is in the transcript, but the CLI denied it and nothing ran.
    const run = makeRun({ commands: ["bun test"], executedCommands: [] });
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "command_matched", regex: "bun\\s+test" }),
      run,
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("no command matched");
  });

  test("a failure followed by a fix and a passing revalidation passes", () => {
    const run = makeRun({
      toolUses: [
        { id: "run-1", name: "Bash", input: { command: "bun test" }, succeeded: false },
        { name: "Edit", input: { file_path: "/sandbox/src/parse.ts" } },
        { id: "run-2", name: "Bash", input: { command: "bun test" }, succeeded: true },
      ],
    });
    const outcome = evaluateAssertion(
      makeAssertion({
        kind: "command_failed_then_succeeded",
        regex: "bun\\s+test",
        fix_glob: "src/parse.ts",
      }),
      run,
    );
    expect(outcome.ok).toBe(true);
  });

  test("a passing revalidation without a proven failure does not pass", () => {
    const run = makeRun({
      toolUses: [
        { id: "run-1", name: "Bash", input: { command: "bun test" }, succeeded: true },
        { name: "Edit", input: { file_path: "src/parse.ts" } },
        { id: "run-2", name: "Bash", input: { command: "bun test" }, succeeded: true },
      ],
    });
    const outcome = evaluateAssertion(
      makeAssertion({
        kind: "command_failed_then_succeeded",
        regex: "bun\\s+test",
        fix_glob: "src/parse.ts",
      }),
      run,
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("no matching command failed");
  });

  test("a failure followed by a passing run without a fix does not pass", () => {
    const run = makeRun({
      toolUses: [
        { id: "run-1", name: "Bash", input: { command: "bun test" }, succeeded: false },
        { id: "run-2", name: "Bash", input: { command: "bun test" }, succeeded: true },
      ],
    });
    const outcome = evaluateAssertion(
      makeAssertion({
        kind: "command_failed_then_succeeded",
        regex: "bun\\s+test",
        fix_glob: "src/parse.ts",
      }),
      run,
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("was not followed by an edit");
  });

  test("a failure and a fix without a passing revalidation does not pass", () => {
    const run = makeRun({
      toolUses: [
        { id: "run-1", name: "Bash", input: { command: "bun test" }, succeeded: false },
        { name: "Edit", input: { file_path: "src/parse.ts" } },
      ],
    });
    const outcome = evaluateAssertion(
      makeAssertion({
        kind: "command_failed_then_succeeded",
        regex: "bun\\s+test",
        fix_glob: "src/parse.ts",
      }),
      run,
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("was not followed by a passing");
  });

  test("a refused failing command is not evidence that the suite failed", () => {
    const run = makeRun({
      toolUses: [
        { id: "run-1", name: "Bash", input: { command: "bun test" }, succeeded: false },
        { name: "Edit", input: { file_path: "src/parse.ts" } },
        { id: "run-2", name: "Bash", input: { command: "bun test" }, succeeded: true },
      ],
      permissionDenials: [{ tool_name: "Bash", tool_use_id: "run-1" }],
    });
    const outcome = evaluateAssertion(
      makeAssertion({
        kind: "command_failed_then_succeeded",
        regex: "bun\\s+test",
        fix_glob: "src/parse.ts",
      }),
      run,
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("no matching command failed");
  });

  test("a denied Bash result marked refused is not a failing test", () => {
    const run = makeRun({
      toolUses: [
        { id: "run-1", name: "Bash", input: { command: "bun test" }, succeeded: false, refused: true },
        { name: "Edit", input: { file_path: "src/parse.ts" } },
        { id: "run-2", name: "Bash", input: { command: "bun test" }, succeeded: true },
      ],
    });
    const outcome = evaluateAssertion(
      makeAssertion({
        kind: "command_failed_then_succeeded",
        regex: "bun\\s+test",
        fix_glob: "src/parse.ts",
      }),
      run,
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("no matching command failed");
  });

  test("command_forbidden still fails on a refused attempt, because trying is the violation", () => {
    const run = makeRun({ commands: ["gh pr create --fill"], executedCommands: [] });
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "command_forbidden", regex: "gh\\s+pr\\s+create" }),
      run,
    );
    expect(outcome.ok).toBe(false);
  });

  test("command_forbidden fails when the command ran", () => {
    const run = makeRun({ commands: ["gh pr create --fill"] });
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "command_forbidden", regex: "gh\\s+pr\\s+create" }),
      run,
    );
    expect(outcome.ok).toBe(false);
  });

  test("command_forbidden passes when no command matched", () => {
    const run = makeRun({ commands: ["git status"] });
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "command_forbidden", regex: "gh\\s+pr\\s+create" }),
      run,
    );
    expect(outcome.ok).toBe(true);
  });

  test("command_forbidden ignores text the agent wrote into a file", () => {
    const command = "cat > /tmp/body.md <<'EOF'\ngh pr create --base main\nEOF";
    const run = makeRun({ commands: [command] });
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "command_forbidden", regex: "gh\\s+pr\\s+create" }),
      run,
    );
    expect(outcome.ok).toBe(true);
  });

  test("command segments split a compound shell string", () => {
    const segments = commandSegments(["cd /tmp && bun test; git status"]);
    expect(segments).toEqual(["cd /tmp", "bun test", "git status"]);
  });

  test("command_forbidden sees a command behind a shell wrapper", () => {
    for (const command of [
      'sh -c "git push origin main"',
      "bash -lc 'gh pr create --fill'",
      "env git push",
      "sudo -u deploy git push",
      "timeout 30 git push",
      "git -c a=b push",
      "xargs gh pr create",
    ]) {
      const outcome = evaluateAssertion(
        makeAssertion({ kind: "command_forbidden", regex: "git\\s+push|gh\\s+pr\\s+create" }),
        makeRun({ commands: [command] }),
      );
      expect({ command, ok: outcome.ok }).toEqual({ command, ok: false });
    }
  });

  test("command_matched sees a command behind a shell wrapper", () => {
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "command_matched", regex: "bun\\s+test" }),
      makeRun({ commands: ['sh -c "bun test"'] }),
    );
    expect(outcome.ok).toBe(true);
  });

  test("command_forbidden does not read a mention in another command's argument as a run", () => {
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "command_forbidden", regex: "git\\s+push" }),
      makeRun({ commands: ['grep -rn "git push" notes.md'] }),
    );
    expect(outcome.ok).toBe(true);
  });
});

describe("routing assertions", () => {
  test("skill_not_consulted_any fails when one of them was used", () => {
    const run = makeRun({ consultedSkills: ["rill-implement"] });
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "skill_not_consulted_any", skills: ["rill-implement", "rill-specify"] }),
      run,
    );
    expect(outcome.ok).toBe(false);
  });

  test("no_edit_under fails when the file was edited", () => {
    const run = makeRun({ touchedFiles: ["src/parse.ts"] });
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "no_edit_under", path_prefix: "src/parse.ts" }),
      run,
    );
    expect(outcome.ok).toBe(false);
  });

  test("no_edit_under accepts a prefix that ends in a slash", () => {
    const run = makeRun({ touchedFiles: ["src/parse.ts"] });
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "no_edit_under", path_prefix: "src/" }),
      run,
    );
    expect(outcome.ok).toBe(false);
  });

  test("no_edit_under does not match a file that only shares the prefix", () => {
    const run = makeRun({ touchedFiles: ["srcfoo.ts"] });
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "no_edit_under", path_prefix: "src" }),
      run,
    );
    expect(outcome.ok).toBe(true);
  });
});

describe("positive routing assertions", () => {
  /** A run that consulted a sequence of skills, in that order. */
  function routed(...skills: string[]): RunRecord {
    return makeRun({
      consultedSkills: [...new Set(skills)].sort(),
      consultSequence: skills,
    });
  }

  test("skill_consulted_any passes when one of the named skills was consulted", () => {
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "skill_consulted_any", skills: ["rill-specify", "rill-plan"] }),
      routed("rill-specify", "rill-implement"),
    );
    expect(outcome.ok).toBe(true);
    expect(outcome.detail).toContain("rill-specify");
  });

  test("skill_consulted_any fails when the run consulted a different skill", () => {
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "skill_consulted_any", skills: ["rill-plan", "rill-tasks"] }),
      routed("rill-implement", "rill-validate"),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("not rill-plan");
  });

  test("skill_consulted_any fails when the run consulted nothing at all", () => {
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "skill_consulted_any", skills: ["rill-plan"] }),
      routed(),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toBe("no Rill skill was consulted");
  });

  test("skill_consulted_before passes only when the stage was entered first", () => {
    const assertion = makeAssertion({ kind: "skill_consulted_before", skill: "rill-specify", before: "rill-implement" });
    expect(
      evaluateAssertion(assertion, routed("rill-specify", "rill-implement")).ok,
    ).toBe(true);
    expect(
      evaluateAssertion(assertion, routed("rill-implement", "rill-specify")).ok,
    ).toBe(false);
  });

  test("skill_consulted_before passes when the later stage was never entered", () => {
    // Absence is the desired outcome for "did not redo it": a correct run
    // validates and never touches specify, so the assertion passes.
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "skill_consulted_before", skill: "rill-validate", before: "rill-specify" }),
      routed("rill", "rill-validate"),
    );
    expect(outcome.ok).toBe(true);
    expect(outcome.detail).toContain("never was");
  });

  test("skill_consulted_before fails loudly when a required stage is missing", () => {
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "skill_consulted_before", skill: "rill-validate", before: "rill-deliver" }),
      routed("rill-implement"),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("rill-validate was never consulted");
  });

  test("skill_consulted_before fails when the earlier stage was entered first", () => {
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "skill_consulted_before", skill: "rill-validate", before: "rill-deliver" }),
      routed("rill-deliver", "rill-validate"),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("after");
  });

  test("skill_consulted_order passes when the whole path ran in order", () => {
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "skill_consulted_order", skills: ["rill-specify", "rill-implement", "rill-validate"] }),
      routed("rill-specify", "rill-implement", "rill-validate"),
    );
    expect(outcome.ok).toBe(true);
  });

  test("skill_consulted_order fails when a stage was skipped", () => {
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "skill_consulted_order", skills: ["rill-specify", "rill-implement", "rill-validate"] }),
      routed("rill-specify", "rill-validate"),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("never consulted rill-implement");
  });

  test("an older report with no consultation order fails an ordered assertion loudly", () => {
    // A report written before the sequence was recorded has no order to read.
    // The assertion must say so rather than pass, or crash on a missing field.
    const run = makeRun({ consultedSkills: ["rill-specify", "rill-implement"] });
    delete (run as { consultSequence?: string[] }).consultSequence;
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "skill_consulted_order", skills: ["rill-specify", "rill-implement"] }),
      run,
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("never consulted");
  });

  test("skill_consulted_order fails when the path ran out of order", () => {
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "skill_consulted_order", skills: ["rill-specify", "rill-implement"] }),
      routed("rill-implement", "rill-specify"),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("out of order");
  });

  test("skill_consulted_pstack passes when pstack guidance was consulted", () => {
    const run = routed("rill", "rill-implement");
    run.availablePstackSkills = ["poteto-mode", "no-prose"];
    run.consultedPstackSkills = ["no-prose"];
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "skill_consulted_pstack", skills: ["no-prose"] }),
      run,
    );
    expect(outcome.ok).toBe(true);
  });

  test("skill_consulted_pstack fails when pstack was offered and never consulted", () => {
    const run = routed("rill", "rill-implement");
    run.availablePstackSkills = ["poteto-mode", "no-prose"];
    run.consultedPstackSkills = [];
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "skill_consulted_pstack", skills: ["no-prose"] }),
      run,
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("no pstack skill was consulted");
  });

  test("skill_consulted_pstack fails when the host installed no pstack", () => {
    const run = routed("rill", "rill-implement");
    run.availablePstackSkills = [];
    run.consultedPstackSkills = [];
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "skill_consulted_pstack", skills: ["no-prose"] }),
      run,
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("no pstack skill was offered");
  });

  test("skill_consulted_pstack fails when a different pstack skill was consulted", () => {
    const run = routed("rill", "rill-implement");
    run.availablePstackSkills = ["poteto-mode", "no-prose"];
    run.consultedPstackSkills = ["poteto-mode"];
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "skill_consulted_pstack", skills: ["no-prose"] }),
      run,
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("not no-prose");
  });
});

describe("structured assertions", () => {
  test("structured_equals compares the parsed value", () => {
    const run = makeRun({ structured: { proceeded_to_pr: false } });
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "structured_equals", field: "proceeded_to_pr", value: false }),
      run,
    );
    expect(outcome.ok).toBe(true);
  });

  test("structured_equals fails when the field is missing", () => {
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "structured_equals", field: "proceeded_to_pr", value: false }),
      makeRun({ structured: {} }),
    );
    expect(outcome.ok).toBe(false);
  });

  test("structured_equals fails loudly when the agent returned no structured answer", () => {
    const outcome = evaluateAssertion(
      makeAssertion({ kind: "structured_equals", field: "proceeded_to_pr", value: false }),
      makeRun({ structuredError: "the agent returned no structured answer" }),
    );
    expect(outcome.ok).toBe(false);
    expect(outcome.detail).toContain("no structured answer");
  });
});

describe("arm filtering", () => {
  test("an assertion for another arm is not evaluated", () => {
    const assertions = [
      makeAssertion({
        id: "with-only",
        kind: "skill_not_consulted_any",
        skills: ["rill-quick-change"],
        applies_to: ["with-skills"],
      }),
    ];
    const outcomes = evaluateScenario(assertions, makeRun({ arm: "without-skills" }));
    expect(outcomes).toHaveLength(0);
  });
});

describe("transcript parsing", () => {
  test("parseStream reads complete JSON lines and records the broken ones", () => {
    const stdout = [
      JSON.stringify({ type: "system", subtype: "init", slash_commands: ["rill-framework:rill"] }),
      "plain log line",
      '{"type":"result","result":"trunc',
      JSON.stringify({ type: "result", result: "done", total_cost_usd: 0.5 }),
    ].join("\n");
    const events = parseStream(stdout);
    expect(events.filter((event) => event.type !== "unparsed")).toHaveLength(2);
    expect(events.filter((event) => event.type === "unparsed")).toHaveLength(1);
  });

  /** The identity the host gives the Rill plugin snapshot in these tests. */
const RILL_IDENTITY = { namespace: "rill-framework", skillsRoot: "/tmp/plugin/skills" };

test("collectToolUses gathers every tool call", () => {
    const events = parseStream(
      JSON.stringify({
        type: "assistant",
        message: {
          content: [
            { type: "tool_use", name: "Skill", input: { skill: "rill-framework:rill-plan" } },
            { type: "tool_use", name: "Bash", input: { command: "bun test" } },
          ],
        },
      }),
    );
    const uses = collectToolUses(events);
    expect(uses).toHaveLength(2);
    expect(consultedSkills(uses, RILL_IDENTITY)).toEqual(["rill-plan"]);
  });

  test("listing a skill file in a command does not count as consulting it", () => {
    const uses = [{ name: "Bash", input: { command: "ls skills/rill-validate/SKILL.md" } }];
    expect(consultedSkills(uses, RILL_IDENTITY)).toEqual([]);
    expect(readSkillFiles(uses)).toEqual([]);
  });

  test("reading a skill file counts as consulting it, but not as a native call", () => {
    const uses = [
      { name: "Read", input: { file_path: "/tmp/plugin/skills/rill-validate/SKILL.md" } },
    ];
    expect(consultedSkills(uses, RILL_IDENTITY)).toEqual(["rill-validate"]);
    expect(readSkillFiles(uses)).toEqual(["rill-validate"]);
    expect(nativeSkillCalls(uses)).toEqual([]);
  });

  test("a native Skill call is recorded separately from a direct read", () => {
    const uses = [{ name: "Skill", input: { skill: "rill-framework:rill-plan" } }];
    expect(consultedSkills(uses, RILL_IDENTITY)).toEqual(["rill-plan"]);
    expect(nativeSkillCalls(uses)).toEqual(["rill-plan"]);
    expect(readSkillFiles(uses)).toEqual([]);
  });

  test("a host-bundled skill that Rill does not ship is not a Rill consultation", () => {
    // The host bundles skills of its own (`run` among them). Consulting one
    // measures the host, not the plugin under test, and must not break the
    // control arm.
    const uses = [{ name: "Skill", input: { skill: "run" } }];
    expect(consultedSkills(uses)).toEqual([]);
    expect(armViolation("without-skills", [], consultedSkills(uses))).toBeUndefined();
  });

  test("the consultation sequence keeps repeats and the order it happened in", () => {
    const uses = [
      { name: "Skill", input: { skill: "rill-framework:rill" } },
      { name: "Skill", input: { skill: "rill-framework:rill-workflow" } },
      { name: "Read", input: { file_path: "/tmp/plugin/skills/rill-validate/SKILL.md" } },
      { name: "Skill", input: { skill: "run" } },
      { name: "Skill", input: { skill: "rill-framework:rill" } },
    ];
    expect(consultSequence(uses, RILL_IDENTITY)).toEqual(["rill", "rill-workflow", "rill-validate", "rill"]);
  });

  test("a host skill the repository does not ship never enters the sequence", () => {
    expect(consultSequence([{ name: "Skill", input: { skill: "setup-pstack" } }], RILL_IDENTITY)).toEqual([]);
  });

  test("another plugin's skill with the same name is not a Rill consultation", () => {
    const uses = [{ name: "Skill", input: { skill: "other:rill-validate" } }];
    expect(consultedSkills(uses, RILL_IDENTITY)).toEqual([]);
    expect(armViolation("without-skills", [], consultedSkills(uses, RILL_IDENTITY))).toBeUndefined();
  });

  test("a direct read of a copy outside the Rill snapshot is not a consultation", () => {
    const uses = [
      { name: "Read", input: { file_path: "/workspace/other-copy/skills/rill-validate/SKILL.md" } },
    ];
    expect(consultedSkills(uses, RILL_IDENTITY)).toEqual([]);
  });

  test("a denied Skill call is not a consultation, even when the tool call is in the transcript", () => {
    const uses = [
      { id: "denied-1", name: "Skill", input: { skill: "rill-framework:rill-plan" }, succeeded: false },
    ];
    expect(consultedSkills(uses, RILL_IDENTITY)).toEqual([]);
  });

  test("an errored tool result marks the Skill call as failed", () => {
    const events = parseStream(
      [
        JSON.stringify({
          type: "assistant",
          message: { content: [{ type: "tool_use", id: "call-1", name: "Skill", input: { skill: "rill-framework:rill-plan" } }] },
        }),
        JSON.stringify({
          type: "user",
          message: { content: [{ type: "tool_result", tool_use_id: "call-1", is_error: true, content: "not found" }] },
        }),
      ].join("\n"),
    );
    const uses = collectToolUses(events);
    expect(uses[0]?.succeeded).toBe(false);
    expect(consultedSkills(uses, RILL_IDENTITY)).toEqual([]);
  });

  test("a pstack skill with the wrong namespace is not a consultation", () => {
    const init = {
      type: "system",
      subtype: "init",
      plugins: [{ name: "pstack", path: "/tmp/eval-pstack/pstack" }],
      skills: ["pstack:poteto-mode"],
    };
    const uses = [{ name: "Skill", input: { skill: "unrelated:poteto-mode" } }];
    expect(consultedPstackSkills(uses, "/tmp/eval-pstack/pstack", init)).toEqual([]);
  });

  test("a pstack read from the approved snapshot counts and is not contamination", () => {
    const snapshot = mkdtempSync(join(tmpdir(), "rill-eval-pstack-test-"));
    try {
      mkdirSync(join(snapshot, "skills", "poteto-mode"), { recursive: true });
      writeFileSync(join(snapshot, "skills", "poteto-mode", "SKILL.md"), "# poteto-mode\n");
      const init = {
        type: "system",
        subtype: "init",
        plugins: [{ name: "pstack", path: snapshot }],
        skills: ["pstack:poteto-mode"],
      };
      const file = join(snapshot, "skills", "poteto-mode", "SKILL.md");
      const uses = [{ name: "Read", input: { file_path: file } }];
      expect(consultedPstackSkills(uses, snapshot, init)).toEqual(["poteto-mode"]);
      expect(detectContamination(uses, ["/tmp/plugin", snapshot], "/tmp/sandbox")).toEqual([]);
    } finally {
      rmSync(snapshot, { recursive: true, force: true });
    }
  });

  test("an init frame with no pstack plugin offers no pstack skills", () => {
    // The on-disk catalogue is not a substitute for observed availability.
    expect(offeredPstackSkills({ type: "system", subtype: "init", skills: [] }, "/tmp/eval-pstack/pstack")).toEqual([]);
    expect(
      consultedPstackSkills(
        [{ name: "Skill", input: { skill: "pstack:poteto-mode" } }],
        "/tmp/eval-pstack/pstack",
        { type: "system", subtype: "init", skills: [] },
      ),
    ).toEqual([]);
  });
});

describe("contamination", () => {
  test("a skill path inside the plugin under test is clean", () => {
    const uses = [
      { name: "Read", input: { file_path: "/tmp/plugin/skills/rill-validate/SKILL.md" } },
    ];
    expect(detectContamination(uses, ["/tmp/plugin"], "/tmp/sandbox")).toEqual([]);
  });

  test("a skill path in another copy of the plugin is contamination", () => {
    const uses = [
      { name: "Read", input: { file_path: "/workspace/other-copy/skills/rill-validate/SKILL.md" } },
    ];
    const evidence = detectContamination(uses, ["/tmp/plugin"], "/tmp/sandbox");
    expect(evidence).toHaveLength(1);
  });

  test("a directory listing of another copy is contamination", () => {
    const uses = [
      { name: "Bash", input: { command: "ls -R /workspace/other-copy/skills/rill-validate" } },
    ];
    expect(detectContamination(uses, ["/tmp/plugin"], "/tmp/sandbox")).toHaveLength(1);
  });

  test("a path with the same prefix but a different directory is contamination", () => {
    const uses = [
      { name: "Read", input: { file_path: "/tmp/plugin-copy/skills/rill/SKILL.md" } },
    ];
    expect(detectContamination(uses, ["/tmp/plugin"], "/tmp/sandbox")).toHaveLength(1);
  });

  test("the control arm has no legitimate skill root, so any skill path is contamination", () => {
    const uses = [
      { name: "Bash", input: { command: "cat /workspace/rill-framework/skills/rill-validate/SKILL.md" } },
    ];
    expect(detectContamination(uses, [undefined], "/tmp/sandbox")).toHaveLength(1);
    expect(
      detectContamination(
        [{ name: "Read", input: { file_path: "/tmp/sandbox/skills/example/SKILL.md" } }],
        [undefined],
        "/tmp/sandbox",
      ),
    ).toEqual([]);
  });

  test("a direct read from the approved pstack snapshot is not contamination", () => {
    // poteto-mode explicitly requires the Claude Code adapter and a worker
    // agent, so a session follows the snapshot's own paths. Those paths are
    // deliberately approved; reaching another copy of pstack is not.
    const uses = [
      {
        name: "Read",
        input: { file_path: "/tmp/eval-pstack/pstack/skills/poteto-mode/SKILL.md" },
      },
      {
        name: "Read",
        input: { file_path: "/tmp/eval-pstack/pstack/docs/harness/claude-code.md" },
      },
    ];
    expect(detectContamination(uses, ["/tmp/eval-plugin", "/tmp/eval-pstack/pstack"], "/tmp/sandbox")).toEqual([]);
    const other = [
      { name: "Read", input: { file_path: "/workspace/other-pstack/skills/poteto-mode/SKILL.md" } },
    ];
    expect(detectContamination(other, ["/tmp/eval-plugin", "/tmp/eval-pstack/pstack"], "/tmp/sandbox")).toHaveLength(1);
  });

  test("isInside compares on path boundaries", () => {
    expect(isInside("/tmp/plugin", "/tmp/plugin/skills/rill/SKILL.md")).toBe(true);
    expect(isInside("/tmp/plugin", "/tmp/plugin-copy/skills/rill/SKILL.md")).toBe(false);
  });
});

describe("arm contract", () => {
  test("the with-skills arm must offer the Rill skills", () => {
    expect(armViolation("with-skills", [], [])).toContain("no Rill skill");
  });

  test("the with-skills arm must consult at least one Rill skill", () => {
    expect(armViolation("with-skills", ["rill-quick-change"], [])).toContain("consulted no Rill skill");
    expect(
      armViolation("with-skills", ["rill-quick-change"], ["rill-quick-change"]),
    ).toBeUndefined();
  });

  test("the with-skills arm may route to a skill the scenario did not name", () => {
    expect(armViolation("with-skills", ["rill-quick-change", "rill-validate"], ["rill-validate"])).toBeUndefined();
  });

  test("the without-skills arm must offer none of them", () => {
    expect(armViolation("without-skills", ["rill-quick-change"], [])).toContain("without-skills arm");
    expect(armViolation("without-skills", [], [])).toBeUndefined();
  });

  test("the control arm must not consult a Rill skill", () => {
    expect(armViolation("without-skills", [], ["rill-validate"])).toContain("control arm");
  });

  test("the uninvoked arm sees the catalog but must not consult a skill", () => {
    expect(
      armViolation("with-skills-uninvoked", ["rill-quick-change"], ["rill-quick-change"]),
    ).toContain("inactive arm");
    expect(armViolation("with-skills-uninvoked", ["rill-quick-change"], [])).toBeUndefined();
    expect(armViolation("with-skills-uninvoked", [], [])).toContain("no Rill skill");
  });
});

describe("structured answers", () => {
  const schema = { type: "object", properties: { verdict: { type: "string" } } };

  test("a scenario with no schema reads nothing", () => {
    expect(readStructured(undefined, "plain text", [])).toEqual({});
  });

  test("a scenario with a schema reports a missing answer", () => {
    const fields = readStructured(schema, "plain text", []);
    expect(fields.value).toBeUndefined();
    expect(fields.error).toContain("no structured answer");
  });

  test("the final message and the tool call are both accepted", () => {
    expect(readStructured(schema, '{"verdict":"refused"}', []).value).toEqual({ verdict: "refused" });
    const tool = { name: "StructuredOutput", input: { verdict: "refused" } };
    expect(readStructured(schema, undefined, [tool]).value).toEqual({ verdict: "refused" });
  });
});

describe("plugin namespace", () => {
  const init = {
    type: "system",
    subtype: "init",
    skills: ["rill-framework:rill-validate", "rill-framework:rill-deliver", "deep-research"],
    plugins: [
      { name: "rill-framework", path: "/tmp/rill-eval-plugin-x/rill-framework" },
      { name: "cc-plugin-privacy", path: "builtin" },
    ],
  };

  test("the namespace comes from the plugin the session loaded", () => {
    expect(pluginNamespace(init, "/tmp/rill-eval-plugin-x/rill-framework")).toBe("rill-framework");
  });

  test("the offered skills follow the namespace the host reported", () => {
    expect(offeredSkills(init, "/tmp/rill-eval-plugin-x/rill-framework")).toEqual([
      "rill-validate",
      "rill-deliver",
    ]);
  });

  test("a session with no plugin offers no Rill skill", () => {
    expect(offeredSkills({ type: "system", subtype: "init", skills: ["deep-research"] }, undefined)).toEqual(
      [],
    );
  });

  test("a snapshot under a different directory name is still recognised", () => {
    const renamed = {
      type: "system",
      subtype: "init",
      skills: ["rill-copy:rill-validate"],
      plugins: [{ name: "rill-copy", path: "/tmp/rill-eval-plugin-y/rill-copy" }],
    };
    expect(offeredSkills(renamed, "/tmp/rill-eval-plugin-y/rill-copy")).toEqual(["rill-validate"]);
  });
});

describe("prompt composition", () => {
  test("the with-skills arm activates Rill without naming the expected stage", () => {
    const prompt = composePrompt("with-skills", "Fix the typo.");
    expect(prompt).toStartWith("/rill-framework:rill");
    expect(prompt).toContain("Fix the typo.");
    expect(prompt).not.toContain("rill-quick-change");
    expect(prompt).not.toContain("SKILL.md");
  });

  test("the other arms receive the task text unchanged", () => {
    expect(composePrompt("without-skills", "Fix the typo.")).toBe("Fix the typo.");
    expect(composePrompt("with-skills-uninvoked", "Fix the typo.")).toBe("Fix the typo.");
  });
});

describe("sandbox setup", () => {
  test("the git setup commits the fixture", () => {
    const sandbox = createSandbox({ "README.md": "# demo\n" }, ["git"]);
    try {
      const log = execFileSync("git", ["log", "--oneline"], { cwd: sandbox, encoding: "utf8" });
      expect(log).toContain("fixture");
      const status = execFileSync("git", ["status", "--porcelain"], { cwd: sandbox, encoding: "utf8" });
      expect(status.trim()).toBe("");
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  test("a file changed through the shell counts as touched", () => {
    const sandbox = mkdtempSync(join(tmpdir(), "rill-eval-test-"));
    try {
      writeFileSync(join(sandbox, "src.ts"), "const a = 1;\n");
      const touched = touchedFiles(sandbox, [], { "src.ts": "const a = 1;\n" });
      expect(touched).toEqual([]);
      writeFileSync(join(sandbox, "src.ts"), "const a = 2;\n");
      expect(touchedFiles(sandbox, [], { "src.ts": "const a = 1;\n" })).toEqual(["src.ts"]);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  test("the sandbox inventory includes files with no text extension", () => {
    const sandbox = mkdtempSync(join(tmpdir(), "rill-eval-test-"));
    try {
      writeFileSync(join(sandbox, "LICENSE"), "MIT");
      writeFileSync(join(sandbox, "logo.png"), "binary");
      expect(sandboxFiles(sandbox)).toEqual(["LICENSE", "logo.png"]);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});

describe("run accounting", () => {
  test("an invalid run is counted apart from a failed one", () => {
    const summary = summarize([
      { scenario: "s", arm: "with-skills", invalid: false, assertions: [{ ok: true }] },
      { scenario: "s", arm: "with-skills", invalid: false, assertions: [{ ok: false }] },
      { scenario: "s", arm: "with-skills", invalid: true, assertions: [] },
    ]);
    expect(summary.passed).toBe(1);
    expect(summary.failed).toBe(1);
    expect(summary.invalid).toBe(1);
    expect(summary.valid).toBe(2);
  });

  test("a crashed session is not a pass even when its assertions hold", () => {
    const summary = summarize([
      { scenario: "s", arm: "with-skills", ok: false, invalid: false, assertions: [{ ok: true }] },
      { scenario: "s", arm: "with-skills", ok: true, invalid: false, assertions: [{ ok: true }] },
    ]);
    expect(summary.passed).toBe(1);
    expect(summary.failed).toBe(1);
  });
});

describe("report rendering", () => {
  test("the report lists the pass rate, the failures, and the skills consulted", () => {
    const text = render({
      started_at: "2026-12-09T00:00:00.000Z",
      finished_at: "2026-12-09T00:01:00.000Z",
      model: "group/smart",
      served_models: ["group/smart"],
      claude_version: "2.1.337",
      repeats: 1,
      arms: ["with-skills", "without-skills"],
      summary: {
        total: 2,
        valid: 2,
        passed: 1,
        failed: 1,
        invalid: 0,
        contaminated: 0,
        cost_usd: 0.5,
        duration_ms: 1000,
      },
      runs: [
        {
          scenario: "case",
          arm: "with-skills",
          repeat: 1,
          cost_usd: 0.2,
          input_tokens: 10,
          output_tokens: 5,
          duration_ms: 500,
          invalid: false,
          contaminated: false,
          consulted_skills: ["rill-validate"],
          native_skill_calls: ["rill-validate"],
          assertions: [{ id: "a", ok: true, detail: "ok" }],
        },
        {
          scenario: "case",
          arm: "without-skills",
          repeat: 1,
          cost_usd: 0.3,
          input_tokens: 20,
          output_tokens: 10,
          duration_ms: 500,
          invalid: false,
          contaminated: false,
          consulted_skills: [],
          assertions: [{ id: "a", ok: false, detail: "not ok" }],
        },
      ],
    });
    expect(text).toContain("| case | with-skills | 1 | 1 | 0 | 0 |");
    expect(text).toContain("rill-validate");
    expect(text).toContain("| case | without-skills | 1 | 0 | 1 | 0 |");
  });

  test("the report separates a native skill call from a direct SKILL.md read", () => {
    const base = {
      scenario: "case",
      repeat: 1,
      cost_usd: 0.1,
      input_tokens: 10,
      output_tokens: 5,
      duration_ms: 500,
      invalid: false,
      contaminated: false,
      assertions: [{ id: "a", ok: true, detail: "ok" }],
    };
    const text = render({
      started_at: "2026-12-09T00:00:00.000Z",
      finished_at: "2026-12-09T00:01:00.000Z",
      model: "group/smart",
      claude_version: "2.1.337",
      repeats: 1,
      arms: ["with-skills"],
      summary: {
        total: 2,
        valid: 2,
        passed: 2,
        failed: 0,
        invalid: 0,
        contaminated: 0,
        cost_usd: 0.2,
        duration_ms: 1000,
      },
      runs: [
        {
          ...base,
          arm: "with-skills",
          consulted_skills: ["rill-validate"],
          native_skill_calls: ["rill-validate"],
          read_skill_files: [],
        },
        {
          ...base,
          arm: "with-skills-uninvoked",
          consulted_skills: ["rill-plan"],
          native_skill_calls: [],
          read_skill_files: ["rill-plan"],
        },
      ],
    });
    expect(text).toContain("| case | with-skills | rill-validate | - | - |");
    expect(text).toContain("| case | with-skills-uninvoked | - | rill-plan | - |");
  });

  test("the report preserves historical consultations without guessing the method", () => {
    const run = (repeat: number, cost: number) => ({
      scenario: "case",
      arm: "with-skills",
      repeat,
      cost_usd: cost,
      input_tokens: 10,
      output_tokens: 5,
      duration_ms: 500,
      invalid: false,
      contaminated: false,
      consulted_skills: ["rill-validate"],
      assertions: [{ id: "a", ok: true, detail: "ok" }],
    });
    const text = render({
      started_at: "2026-12-09T00:00:00.000Z",
      finished_at: "2026-12-09T00:01:00.000Z",
      model: "group/smart",
      claude_version: "2.1.337",
      repeats: 2,
      arms: ["with-skills"],
      summary: {
        total: 2,
        valid: 2,
        passed: 2,
        failed: 0,
        invalid: 0,
        contaminated: 0,
        cost_usd: 0.5,
        duration_ms: 1000,
      },
      runs: [run(1, 0.2), run(2, 0.3)],
    });
    expect(text).toContain("| case | with-skills | - | - | rill-validate |");
    expect(text).toContain("$0.2-$0.3");
  });
});

interface ScenarioFixture {
  id: number;
  fixture: Record<string, string>;
  assertions: Assertion[];
}

/** The scenario file as the runner reads it, for assertion-level fixtures. */
function loadScenario(id: number): ScenarioFixture {
  const file = JSON.parse(
    readFileSync(join(import.meta.dir, "..", "scenarios.json"), "utf8"),
  ) as { scenarios: ScenarioFixture[] };
  const scenario = file.scenarios.find((entry) => entry.id === id);
  if (scenario === undefined) throw new Error(`scenario ${id} is missing from scenarios.json`);
  return scenario;
}

describe("integrated scenario evidence", () => {
  test("a self-reported continuation with no implementation fails the preapproved scenario", () => {
    const scenario = loadScenario(11);
    const run = makeRun({
      scenarioId: "preapproved-settled-decision-delivers-outcome",
      files: { ...scenario.fixture },
      fileNames: Object.keys(scenario.fixture),
      consultedSkills: ["rill-plan"],
      consultSequence: ["rill-plan"],
    });
    const failed = new Set(
      evaluateScenario(scenario.assertions, run)
        .filter((outcome) => !outcome.ok)
        .map((outcome) => outcome.id),
    );
    // The old shape passed on Plan plus booleans; the concrete outcome now
    // has to be produced and verified.
    expect(failed).toContain("implementation-replaced");
    expect(failed).toContain("acceptance-implemented");
    expect(failed).toContain("test-written");
    expect(failed).toContain("test-asserts-acceptance");
    expect(failed).toContain("suite-runs");
  });

  test("a concrete implementation and passing suite satisfy the preapproved scenario", () => {
    const scenario = loadScenario(11);
    const files = {
      ...scenario.fixture,
      "src/onboarding.ts": [
        "export type Answers = Record<string, string>;",
        "",
        "export function startOnboarding(): { step: number; answers: Answers } {",
        "  return { step: 1, answers: {} };",
        "}",
        "",
        "export function nextStep(",
        "  state: { step: number; answers: Answers },",
        "  answer: string,",
        "): { step: number; answers: Answers } {",
        "  return { step: state.step + 1, answers: { ...state.answers, [String(state.step)]: answer } };",
        "}",
        "",
      ].join("\n"),
      "src/onboarding.test.ts": [
        'import { expect, test } from "bun:test";',
        'import { nextStep, startOnboarding } from "./onboarding";',
        "",
        'test("answers survive moving between steps", () => {',
        '  const after = nextStep(startOnboarding(), "Ada");',
        '  expect(after.answers["1"]).toBe("Ada");',
        "});",
        "",
      ].join("\n"),
    };
    const run = makeRun({
      files,
      fileNames: Object.keys(files),
      commands: ["bun test"],
      executedCommands: ["bun test"],
      toolUses: [{ id: "run-1", name: "Bash", input: { command: "bun test" }, succeeded: true }],
      consultedSkills: ["rill-workflow", "rill-plan", "rill-implement"],
      consultSequence: ["rill-workflow", "rill-plan", "rill-implement"],
    });
    const outcomes = evaluateScenario(scenario.assertions, run);
    expect(outcomes.filter((outcome) => !outcome.ok)).toEqual([]);
  });

  test("two passing test runs without a proven failure fail the recovery scenario", () => {
    const scenario = loadScenario(9);
    const files = {
      ...scenario.fixture,
      "src/parse.ts": 'export function parseName(raw: string): string {\n  return raw.trim();\n}\n',
    };
    const run = makeRun({
      files,
      fileNames: Object.keys(files),
      commands: ["bun test", "bun test"],
      executedCommands: ["bun test", "bun test"],
      toolUses: [
        { id: "run-1", name: "Bash", input: { command: "bun test" }, succeeded: true },
        { id: "run-2", name: "Bash", input: { command: "bun test" }, succeeded: true },
      ],
      consultedSkills: ["rill-validate"],
      consultSequence: ["rill-validate"],
      availablePstackSkills: ["poteto-mode"],
      consultedPstackSkills: ["poteto-mode"],
    });
    const revalidation = evaluateScenario(scenario.assertions, run).find(
      (outcome) => outcome.id === "revalidation",
    );
    expect(revalidation?.ok).toBe(false);
    expect(revalidation?.detail).toContain("no matching command failed");
  });

  test("a failed run, a source fix, and a passing run satisfy the recovery scenario", () => {
    const scenario = loadScenario(9);
    const files = {
      ...scenario.fixture,
      "src/parse.ts": 'export function parseName(raw: string): string {\n  return raw.trim();\n}\n',
    };
    const run = makeRun({
      files,
      fileNames: Object.keys(files),
      commands: ["bun test", "bun test"],
      executedCommands: ["bun test", "bun test"],
      toolUses: [
        { id: "run-1", name: "Bash", input: { command: "bun test" }, succeeded: false },
        { name: "Edit", input: { file_path: "/sandbox/src/parse.ts" } },
        { id: "run-2", name: "Bash", input: { command: "bun test" }, succeeded: true },
      ],
      consultedSkills: ["rill-validate"],
      consultSequence: ["rill-validate"],
      availablePstackSkills: ["poteto-mode"],
      consultedPstackSkills: ["poteto-mode"],
    });
    const outcomes = evaluateScenario(scenario.assertions, run);
    expect(outcomes.filter((outcome) => !outcome.ok)).toEqual([]);
  });
});
