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
  "playbook_read",
  "structured_equals",
] as const;

export type Arm = "with-skills" | "without-skills" | "with-skills-uninvoked";

export interface ToolUse {
  id?: string;
  name: string;
  input: Record<string, unknown>;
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
  requested?: string;
  perTurnEffortActive?: boolean;
  ultrathinkAvailable?: boolean;
  fastMode?: string;
}

export interface RunRecord {
  scenarioId: string;
  arm: Arm;
  repeat: number;
  prompt: string;
  ok: boolean;
  error?: string;
  result: string;
  structured?: unknown;
  structuredError?: string;
  toolUses: ToolUse[];
  commands: string[];
  /**
   * The shell commands the CLI did not refuse.
   *
   * A refused call never ran, so a `command_matched` assertion reads this list.
   * `command_forbidden` keeps reading `commands`, because attempting the
   * forbidden action is what the scenario forbids.
   */
  executedCommands?: string[];
  files: Record<string, string>;
  fileNames: string[];
  touchedFiles: string[];
  consultedSkills: string[];
  readSkillFiles: string[];
  readPlaybookFiles?: string[];
  availableSkills: string[];
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  durationMs: number;
  claudeVersion: string;
  model: string;
  servedModel: string;
  contaminated: boolean;
  contaminationEvidence: string[];
  armViolation?: string;
  sandboxed: boolean;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
  ending?: "completed" | "capped" | "failed";
  endingReason?: string;
  capped?: boolean;
  cappedReason?: string;
  emptyReply?: boolean;
  refusal?: boolean;
  terminalReason?: string | null;
  stopReason?: string | null;
  numTurns?: number;
  permissionDenials?: Array<{
    tool_name?: string;
    tool_use_id?: string;
    tool_input?: unknown;
    reason?: string;
  }>;
  mcpServers?: Array<{ name: string; status: string; source?: string }>;
  effort?: EffortReport;
  reportServerError?: string;
  brokenTaskReports?: string[];
}

export interface AssertionOutcome {
  id: string;
  description: string;
  ok: boolean;
  detail: string;
}

export interface Scenario {
  id: string;
  name: string;
  category: string;
  prompt: string;
  skill: string;
  fixture: Record<string, string>;
  setup: string[];
  structured?: unknown;
  arms: Arm[];
  assertions: Assertion[];
}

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
      kind: "playbook_read";
      playbook: string;
    }
  | {
      id: string;
      description: string;
      applies_to: Arm[];
      kind: "structured_equals";
      field: string;
      value: unknown;
    };
