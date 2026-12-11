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
  "command_count",
  "command_failed_then_succeeded",
  "command_forbidden",
  "no_edit_under",
  "skill_not_consulted_any",
  "skill_consulted_any",
  "skill_consulted_before",
  "skill_consulted_order",
  "skill_consulted_pstack",
  "structured_equals",
] as const;

/**
 * The comparison arms of a paired run.
 *
 * - `with-skills` activates Rill once and states the task without naming the
 *   expected stage; routing and the consulted skill are what the run measures.
 * - `without-skills` is the control: the same task with no plugin at all.
 * - `with-skills-uninvoked` measures isolation: the plugin is loaded but Rill
 *   is not activated, so no Rill skill may be consulted.
 */
export type Arm = "with-skills" | "without-skills" | "with-skills-uninvoked";

/** A tool call recorded in the transcript. */
export interface ToolUse {
  /** The CLI's id for the call, used to match a call with its refusal. */
  id?: string;
  name: string;
  input: Record<string, unknown>;
  /**
   * Whether the tool returned successfully, when the transcript says.
   *
   * A call the transcript proves failed or was refused did not load a skill.
   * An absent value means the result was not recorded, so older transcripts
   * keep their existing meaning rather than being rewritten as failures.
   */
  succeeded?: boolean;
  /** The CLI refused the call, so nothing ran. */
  refused?: boolean;
}

/**
 * The effort a session ran at.
 *
 * The CLI does not echo the effort level it used, so this is what it does
 * report: whether the per-turn effort was active, whether the extended
 * thinking mode was available, and whether fast mode was on. A report that
 * compares two runs needs these, because two runs at different effort read as
 * model drift.
 */
export interface EffortReport {
  /** The level the harness asked for, when it asked for one. */
  requested?: string;
  /** Whether the CLI ran with the per-turn effort active. */
  perTurnEffortActive?: boolean;
  /** Whether the CLI offered the extended thinking mode. */
  ultrathinkAvailable?: boolean;
  /** Whether the CLI ran in fast mode. */
  fastMode?: string;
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
  /** Every shell command the agent attempted, including ones the CLI refused. */
  commands: string[];
  /**
   * The shell commands the CLI did not refuse.
   *
   * A refused call never ran, so a `command_matched` assertion reads this list.
   * `command_forbidden` keeps reading `commands`, because attempting the
   * forbidden action is what the scenario forbids.
   */
  executedCommands?: string[];
  /** Text files in the sandbox after the run, keyed by relative path. */
  files: Record<string, string>;
  /** Every file in the sandbox after the run, including binary ones. */
  fileNames: string[];
  /** Files the agent created or edited, by tool call or by content change. */
  touchedFiles: string[];
  /** Normalized skill names the agent consulted, by native call or direct read. */
  consultedSkills: string[];
  /** Skills the agent invoked through the host's Skill tool. */
  nativeSkillCalls: string[];
  /** Skill documents the agent read directly. */
  readSkillFiles: string[];
  /**
   * Every Rill skill consultation in the order it happened.
   *
   * Routing is an ordered claim — the agent enters at the right stage and
   * continues to the next one — so the transcript order has to survive the
   * run record. The lists above stay sorted and deduplicated for reporting;
   * this one keeps repeats and sequence.
   */
  consultSequence: string[];
  /** The Rill skills the host offered in this session, as bare names. */
  availableSkills: string[];
  /**
   * The pstack skills the host offered in this session, as bare names.
   *
   * pstack is a separately installed plugin Rill defers to; it is not shipped
   * by Rill and not distributed in this repository. Empty on a host without
   * pstack, and always empty in the control arm.
   */
  availablePstackSkills: string[];
  /** The pstack skills the agent consulted, by native call or direct read. */
  consultedPstackSkills: string[];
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
  /** The session ran behind a filesystem boundary, not just an isolated HOME. */
  sandboxed: boolean;
  /** Cache read tokens from the model's usage (if reported). */
  cacheReadInputTokens?: number;
  /** Cache creation tokens from the model's usage (if reported). */
  cacheCreationInputTokens?: number;
  /** How the session ended: it completed, a limit cut it short, or it failed. */
  ending?: "completed" | "capped" | "failed";
  /** The reason the session ended, verbatim. */
  endingReason?: string;
  /** Whether the run was capped (a limit cut it short). */
  capped?: boolean;
  /** The specific cap reason if capped. */
  cappedReason?: string;
  /** The session ended without text and without a tool call. */
  emptyReply?: boolean;
  /** The model refused the task. */
  refusal?: boolean;
  /** The CLI's own terminal reason for the run. */
  terminalReason?: string | null;
  /** The CLI's own stop reason for the run. */
  stopReason?: string | null;
  /** How many turns the session took. */
  numTurns?: number;
  /** The calls the CLI refused to make. */
  permissionDenials?: Array<{
    tool_name?: string;
    tool_use_id?: string;
    tool_input?: unknown;
    reason?: string;
  }>;
  /** The MCP servers the session offered, with their connection status. */
  mcpServers?: Array<{ name: string; status: string; source?: string }>;
  /** The effort the CLI reported for the session. */
  effort?: EffortReport;
  /** Why the report tool was not available, when it was not. */
  reportServerError?: string;
  /** Broken-task reports the agent filed through the report tool. */
  brokenTaskReports?: string[];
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
      kind: "command_count";
      regex: string;
      min: number;
    }
  | {
      id: string;
      description: string;
      applies_to: Arm[];
      /**
       * A matching command must fail, the fix must edit `fix_glob`, and a
       * later matching command must succeed, in that order.
       *
       * This is the evidence a failure-recovery scenario needs: running the
       * suite twice does not prove the second run passed, and a passing run
       * that was never preceded by a failure proves nothing about recovery.
       */
      kind: "command_failed_then_succeeded";
      regex: string;
      fix_glob: string;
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
      kind: "skill_consulted_any";
      skills: string[];
    }
  | {
      id: string;
      description: string;
      applies_to: Arm[];
      kind: "skill_consulted_before";
      skill: string;
      before: string;
    }
  | {
      id: string;
      description: string;
      applies_to: Arm[];
      kind: "skill_consulted_order";
      skills: string[];
    }
  | {
      id: string;
      description: string;
      applies_to: Arm[];
      kind: "skill_consulted_pstack";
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
