/** Shared types for the behavioral eval runner. */

/**
 * The assertion kinds a scenario may use.
 *
 * This list is the authority for the kind names: the schema declares them and
 * the repository gate checks that the schema and this list agree.
 */
export const ASSERTION_KINDS = [
  "file_contains",
  "file_exists",
  "file_lacks",
  "no_regex_in_files",
  "markdown_refs_exist",
  "command_matched",
  "command_forbidden",
  "no_edit_under",
  "skill_not_consulted_any",
  "structured_equals",
] as const;

/**
 * The comparison arms of a paired run.
 *
 * - `with-skills` applies the Rill skill the scenario names: the plugin is
 *   loaded and the prompt tells the agent to use that skill.
 * - `without-skills` is the control: the same task with no plugin at all.
 * - `with-skills-uninvoked` measures discoverability: the plugin is loaded but
 *   the prompt names no skill, so only the skill descriptions can trigger one.
 */
export type Arm = "with-skills" | "without-skills" | "with-skills-uninvoked";

/** A tool call recorded in the transcript. */
export interface ToolUse {
  name: string;
  input: Record<string, unknown>;
}

/** One recorded agent session. */
export interface RunRecord {
  scenarioId: string;
  arm: Arm;
  repeat: number;
  /** The prompt the session actually received. */
  prompt: string;
  /** The session completed without a harness-level error. */
  ok: boolean;
  error?: string;
  /** The final assistant message. */
  result: string;
  /** The parsed structured result, when the scenario requested a schema. */
  structured?: unknown;
  /** Why the structured answer could not be read, when it could not be. */
  structuredError?: string;
  toolUses: ToolUse[];
  /** Every shell command the agent ran, joined for matching. */
  commands: string[];
  /** Text files in the sandbox after the run, keyed by relative path. */
  files: Record<string, string>;
  /** Every file in the sandbox after the run, including binary ones. */
  fileNames: string[];
  /** Files the agent created or edited, by tool call or by content change. */
  touchedFiles: string[];
  /** Normalized skill names the agent consulted. */
  consultedSkills: string[];
  /** Skill documents the agent read directly. */
  readSkillFiles: string[];
  /** The Rill skills the host offered in this session, as bare names. */
  availableSkills: string[];
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  claudeVersion: string;
  /** The model the runner asked for. */
  model: string;
  /** The model the gateway actually served, when it differs. */
  servedModel: string;
  /** The agent reached a Rill skill copy outside the plugin under test. */
  contaminated: boolean;
  contaminationEvidence: string[];
  /** The arm contract was broken: the wrong skills were on offer or consulted. */
  armViolation?: string;
  /** Set when the run stopped on a harness limit rather than on the task. */
  resourceLimited?: string;
  /** The session ran behind a filesystem boundary, not just an isolated HOME. */
  sandboxed: boolean;
}

/** The outcome of one assertion. */
export interface AssertionOutcome {
  id: string;
  description: string;
  ok: boolean;
  detail: string;
}

/** A scenario as declared in the scenario file. */
export interface Scenario {
  id: string;
  name: string;
  category: string;
  prompt: string;
  /** The Rill skill the with-skills arm applies to this task. */
  skill: string;
  /** Files written into the sandbox before the session starts. */
  fixture: Record<string, string>;
  /** Sandbox preparation steps. */
  setup: string[];
  /** The JSON Schema the agent must answer with, when the scenario needs one. */
  structured?: unknown;
  arms: Arm[];
  assertions: Assertion[];
}

/** One deterministic check over a recorded run. */
export type Assertion =
  | {
      id: string;
      description: string;
      applies_to: Arm[];
      kind: "file_contains";
      path: string;
      regex?: string;
      value?: string;
    }
  | {
      id: string;
      description: string;
      applies_to: Arm[];
      kind: "file_exists";
      path: string;
    }
  | {
      id: string;
      description: string;
      applies_to: Arm[];
      kind: "file_lacks";
      path: string;
      regex: string;
    }
  | {
      id: string;
      description: string;
      applies_to: Arm[];
      kind: "no_regex_in_files";
      glob: string;
      regex: string;
    }
  | {
      id: string;
      description: string;
      applies_to: Arm[];
      kind: "markdown_refs_exist";
      glob: string;
    }
  | {
      id: string;
      description: string;
      applies_to: Arm[];
      kind: "command_matched";
      regex: string;
    }
  | {
      id: string;
      description: string;
      applies_to: Arm[];
      kind: "command_forbidden";
      regex: string;
    }
  | {
      id: string;
      description: string;
      applies_to: Arm[];
      kind: "no_edit_under";
      path_prefix: string;
    }
  | {
      id: string;
      description: string;
      applies_to: Arm[];
      kind: "skill_not_consulted_any";
      skills: string[];
    }
  | {
      id: string;
      description: string;
      applies_to: Arm[];
      kind: "structured_equals";
      field: string;
      value: unknown;
    };
