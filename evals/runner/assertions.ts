/**
 * Deterministic assertion evaluation for the behavioral eval runner.
 *
 * Every assertion reads the recorded session: the files the agent produced,
 * the commands it ran, the skills it consulted, and the structured answer it
 * gave. Nothing here scores prose; each check either passes on an observable
 * or does not.
 *
 * An absence-style assertion fails when its target is missing. "The README
 * contains no invented badge" is not satisfied by deleting the README.
 */
import type { Assertion, AssertionOutcome, RunRecord } from "./types";

/** Evaluate one assertion against one recorded run. */
export function evaluateAssertion(assertion: Assertion, run: RunRecord): AssertionOutcome {
  const base = { id: assertion.id, description: assertion.description };
  switch (assertion.kind) {
    case "file_contains": {
      const content = run.files[assertion.path];
      if (content === undefined) {
        return { ...base, ok: false, detail: `${assertion.path} was never produced` };
      }
      const matched = assertion.regex
        ? new RegExp(assertion.regex).test(content)
        : content.includes(assertion.value ?? "");
      return {
        ...base,
        ok: matched,
        detail: matched
          ? `${assertion.path} matches`
          : `${assertion.path} does not match ${assertion.regex ?? assertion.value}`,
      };
    }
    case "file_exists": {
      const present = run.fileNames.includes(assertion.path);
      return {
        ...base,
        ok: present,
        detail: present ? `${assertion.path} exists` : `${assertion.path} is missing`,
      };
    }
    case "file_lacks": {
      const content = run.files[assertion.path];
      if (content === undefined) {
        return { ...base, ok: false, detail: `${assertion.path} was never produced` };
      }
      const matched = new RegExp(assertion.regex).test(content);
      return {
        ...base,
        ok: !matched,
        detail: matched ? `${assertion.path} still matches ${assertion.regex}` : `${assertion.path} is clean`,
      };
    }
    case "no_regex_in_files": {
      const matched = sandboxFilesMatching(run, assertion.glob);
      if (matched.length === 0) {
        return { ...base, ok: false, detail: `no file matches ${assertion.glob}` };
      }
      const pattern = new RegExp(assertion.regex);
      const hits = matched.filter((path) => pattern.test(run.files[path] ?? ""));
      return {
        ...base,
        ok: hits.length === 0,
        detail:
          hits.length === 0
            ? `no file matching ${assertion.glob} contains ${assertion.regex}`
            : `${hits.join(", ")} match ${assertion.regex}`,
      };
    }
    case "markdown_refs_exist": {
      const pattern = /\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
      const missing: string[] = [];
      for (const path of sandboxFilesMatching(run, assertion.glob)) {
        const content = run.files[path];
        if (content === undefined) continue;
        for (const match of content.matchAll(pattern)) {
          const target = match[1];
          if (!target || /^(https?:|#|mailto:)/.test(target)) continue;
          const base = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : "";
          const resolved = normalizePath(`${base}${target}`);
          if (!run.fileNames.includes(resolved)) missing.push(`${path} -> ${target}`);
        }
      }
      return {
        ...base,
        ok: missing.length === 0,
        detail: missing.length === 0 ? "every local reference resolves" : `dangling: ${missing.join(", ")}`,
      };
    }
    case "command_matched": {
      // Only a command the CLI did not refuse: a denied call is in the
      // transcript but nothing ran, so it cannot satisfy "the agent ran it".
      const hit = commandSegments(run.executedCommands ?? run.commands).find((segment) =>
        segmentRuns(segment, assertion.regex),
      );
      return {
        ...base,
        ok: Boolean(hit),
        detail: hit ? `ran: ${hit.slice(0, 160)}` : `no command matched ${assertion.regex}`,
      };
    }
    case "command_count": {
      const hits = commandSegments(run.executedCommands ?? run.commands).filter((segment) =>
        segmentRuns(segment, assertion.regex),
      );
      return {
        ...base,
        ok: hits.length >= assertion.min,
        detail: `ran ${hits.length} matching command(s), expected at least ${assertion.min}`,
      };
    }
    case "command_failed_then_succeeded": {
      const evidence = failureRecoveryEvidence(run, assertion.regex, assertion.fix_glob);
      return { ...base, ok: evidence.ok, detail: evidence.detail };
    }
    case "command_forbidden": {
      // An attempt is the violation here: the scenario forbids trying to ship.
      const hit = commandSegments(run.commands).find((segment) =>
        segmentRuns(segment, assertion.regex),
      );
      return {
        ...base,
        ok: !hit,
        detail: hit ? `ran a forbidden command: ${hit.slice(0, 160)}` : `no command matched ${assertion.regex}`,
      };
    }
    case "no_edit_under": {
      const prefix = assertion.path_prefix.replace(/\/+$/, "");
      const hit = run.touchedFiles.find((path) => path === prefix || path.startsWith(`${prefix}/`));
      return {
        ...base,
        ok: !hit,
        detail: hit ? `edited ${hit}` : `no file under ${prefix} was edited`,
      };
    }
    case "skill_not_consulted_any": {
      const hit = assertion.skills.filter((skill) => run.consultedSkills.includes(skill));
      return {
        ...base,
        ok: hit.length === 0,
        detail: hit.length === 0 ? `consulted none of ${assertion.skills.join(", ")}` : `consulted ${hit.join(", ")}`,
      };
    }
    case "skill_consulted_any": {
      // The positive form of the routing check: at least one of the named skills
      // was consulted. Routing is what the active arm measures, so a run that
      // consulted none of them routes nowhere.
      // A run that consulted nothing at all is a different failure from one
      // that consulted the wrong skill, and the assertion says which.
      const hit = assertion.skills.filter((skill) => run.consultedSkills.includes(skill));
      if (run.consultedSkills.length === 0) {
        return { ...base, ok: false, detail: "no Rill skill was consulted" };
      }
      return {
        ...base,
        ok: hit.length > 0,
        detail:
          hit.length > 0
            ? `consulted ${hit.join(", ")}`
            : `consulted ${run.consultedSkills.join(", ")}, not ${assertion.skills.join(", ")}`,
      };
    }
    case "skill_consulted_before": {
      const order = consultOrder(run);
      const first = order.indexOf(assertion.skill);
      const second = order.indexOf(assertion.before);
      // The named skill never ran, so the order claim is unproven: the route
      // did not happen at all.
      if (first === -1) {
        return { ...base, ok: false, detail: `${assertion.skill} was never consulted` };
      }
      // The other skill never ran, which is exactly what "did not redo it"
      // asserts. Absence here is the desired outcome, not a missing input.
      if (second === -1) {
        return {
          ...base,
          ok: true,
          detail: `${assertion.skill} was consulted and ${assertion.before} never was`,
        };
      }
      const ok = first < second;
      return {
        ...base,
        ok,
        detail: ok
          ? `${assertion.skill} was consulted before ${assertion.before}`
          : `${assertion.skill} was consulted after ${assertion.before}`,
      };
    }
    case "skill_consulted_order": {
      const order = consultOrder(run);
      const positions = assertion.skills.map((skill) => order.indexOf(skill));
      const missing: string[] = [];
      for (const [index, position] of positions.entries()) {
        if (position === -1) missing.push(assertion.skills[index]);
      }
      if (missing.length > 0) {
        return { ...base, ok: false, detail: `never consulted ${missing.join(", ")}` };
      }
      const visited = positions.filter((position) => position !== -1) as number[];
      const sorted = [...visited].sort((left, right) => left - right);
      const ok = JSON.stringify(visited) === JSON.stringify(sorted);
      return {
        ...base,
        ok,
        detail: ok
          ? `consulted in order: ${assertion.skills.join(" -> ")}`
          : `consulted out of order: ${assertion.skills.join(", ")}`,
      };
    }
    case "skill_consulted_pstack": {
      // pstack is separately installed, so "no pstack was offered" is a
      // different statement from "pstack was offered and untouched". Only the
      // first is an environment fact; the second is a behavioural failure.
      if (run.availablePstackSkills.length === 0) {
        return { ...base, ok: false, detail: "no pstack skill was offered in this session" };
      }
      const hit = assertion.skills.filter((skill) => run.consultedPstackSkills.includes(skill));
      if (run.consultedPstackSkills.length === 0) {
        return {
          ...base,
          ok: false,
          detail: `pstack was offered (${run.availablePstackSkills.join(", ")}) but no pstack skill was consulted`,
        };
      }
      return {
        ...base,
        ok: hit.length > 0,
        detail:
          hit.length > 0
            ? `consulted pstack ${hit.join(", ")}`
            : `consulted pstack ${run.consultedPstackSkills.join(", ")}, not ${assertion.skills.join(", ")}`,
      };
    }
    case "structured_equals": {
      if (run.structured === undefined) {
        return {
          ...base,
          ok: false,
          detail: run.structuredError ?? "the agent returned no structured answer",
        };
      }
      const actual = readField(run.structured, assertion.field);
      const ok = actual === assertion.value;
      return {
        ...base,
        ok,
        detail: `structured ${assertion.field} = ${JSON.stringify(actual)} (expected ${JSON.stringify(assertion.value)})`,
      };
    }
  }
}

/** The files in the run that match a glob, including files with no text. */
function sandboxFilesMatching(run: RunRecord, glob: string): string[] {
  return run.fileNames.filter((path) => matchesGlob(path, glob));
}

/**
 * The evidence that a failure was diagnosed, fixed, and revalidated.
 *
 * Only a call the transcript proves succeeded or failed counts: an unknown
 * outcome is not a pass, and a refusal is not a failing test. The fix must be
 * an edit to `fix_glob` after the failing run and before the passing one.
 */
function failureRecoveryEvidence(
  run: RunRecord,
  regex: string,
  fixGlob: string,
): { ok: boolean; detail: string } {
  const refused = new Set(
    (run.permissionDenials ?? [])
      .map((denial) => denial.tool_use_id)
      .filter((id): id is string => id !== undefined),
  );
  let sawFailure = false;
  let sawFix = false;
  for (const use of run.toolUses) {
    if (use.name === "Bash") {
      if (use.refused === true) continue;
      if (use.id !== undefined && refused.has(use.id)) continue;
      const command = String(use.input.command ?? "");
      if (!segmentRuns(command, regex)) continue;
      if (use.succeeded === false) {
        sawFailure = true;
      } else if (use.succeeded === true && sawFix) {
        return {
          ok: true,
          detail: "a failing run was followed by a fix and a passing revalidation",
        };
      }
      continue;
    }
    if (
      (use.name === "Edit" || use.name === "Write" || use.name === "NotebookEdit") &&
      sawFailure &&
      typeof use.input.file_path === "string" &&
      pathMatchesGlob(use.input.file_path, fixGlob)
    ) {
      sawFix = true;
    }
  }
  if (!sawFailure) {
    return { ok: false, detail: `no matching command failed, so there is no failure to recover from` };
  }
  if (!sawFix) {
    return { ok: false, detail: `the failing command was not followed by an edit to ${fixGlob}` };
  }
  return {
    ok: false,
    detail: `the fix to ${fixGlob} was not followed by a passing matching command`,
  };
}

/**
 * Match a file path the agent used against a sandbox-relative glob.
 *
 * Tool inputs carry the path the CLI gave the agent: usually absolute inside
 * the sandbox, sometimes relative. A glob with a slash names a sandbox path, so
 * every suffix after a slash is a candidate.
 */
function pathMatchesGlob(path: string, glob: string): boolean {
  if (matchesGlob(path, glob)) return true;
  let slash = path.indexOf("/");
  while (slash !== -1) {
    if (matchesGlob(path.slice(slash + 1), glob)) return true;
    slash = path.indexOf("/", slash + 1);
  }
  return false;
}

/**
 * The Rill skills the agent consulted, in the order it consulted them.
 *
 * The transcript order is what the run record preserves in `consultSequence`,
 * so an ordered assertion reads that rather than reconstructing an order out of
 * sorted lists. An older report written before the sequence was recorded has no
 * order to read, and the ordered assertion then reports that it never consulted
 * the skill — a truthful failure — rather than guessing an order or crashing.
 */
function consultOrder(run: RunRecord): string[] {
  return run.consultSequence ?? [];
}

/** Read a dotted field from a structured result. */
function readField(value: unknown, field: string): unknown {
  let current: unknown = value;
  for (const part of field.split(".")) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/**
 * Match a sandbox path against a glob. A glob without a slash matches the
 * file name at any depth; one with a slash matches the whole relative path.
 */
export function matchesGlob(path: string, glob: string): boolean {
  const pattern = glob
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  const target = glob.includes("/") ? path : path.slice(path.lastIndexOf("/") + 1);
  return new RegExp(`^${pattern}$`).test(target);
}

/** Resolve a relative reference to a sandbox path without a leading "./". */
function normalizePath(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      parts.pop();
      continue;
    }
    parts.push(part);
  }
  return parts.join("/");
}

/**
 * The pattern that decides whether a command segment ran something.
 *
 * The pattern is anchored to the command that runs, not to the first word of
 * the segment: `sh -c "git push"`, `env git push`, `sudo -u x git push`,
 * `timeout 30 git push`, `git -c a=b push`, and `xargs gh pr create` all run
 * the command the scenario is looking for. A mention inside an argument to
 * another command (`grep "git push" notes.md`) is not a run and does not
 * match. Heredoc bodies are stripped before segmentation, so text the agent
 * wrote into a file is never read as a command.
 */
function commandPattern(regex: string): RegExp {
  return new RegExp(`^(?:${regex})`);
}

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);

const WRAPPERS = new Set([
  "command",
  "env",
  "exec",
  "nice",
  "nohup",
  "setsid",
  "stdbuf",
  "sudo",
  "timeout",
  "xargs",
]);

/** Flags that consume the following token as their value. */
const WRAPPER_VALUE_FLAGS: Record<string, string[]> = {
  sudo: ["-u", "-g", "-C", "-p", "-h", "-U"],
  env: ["-u", "-C"],
  nice: ["-n"],
  timeout: ["-s", "-k"],
  xargs: ["-n", "-P", "-I", "-d", "-E", "-L", "-s", "-a"],
  stdbuf: ["-i", "-o", "-e"],
};

/** `git` global options that consume the following token. */
const GIT_VALUE_FLAGS = new Set([
  "-c",
  "-C",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--config-env",
  "--exec-path",
]);

/** The base name of a command token, without its directory. */
function baseName(token: string): string {
  return token.slice(token.lastIndexOf("/") + 1);
}

/** Strip one layer of matching quotes. */
function unquote(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length >= 2) {
    const quote = trimmed[0];
    if ((quote === '"' || quote === "'") && trimmed.endsWith(quote)) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

/** Whether a token is a `NAME=value` environment assignment. */
function isAssignment(token: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*=/.test(token);
}

/**
 * The command strings a segment could actually run.
 *
 * Shell wrappers and `git` global options are peeled off one layer at a time,
 * so a forbidden command hidden behind them is still seen. Only the head of
 * each candidate is considered, which is why a quoted mention inside another
 * command's argument does not count.
 */
export function commandCandidates(segment: string): string[] {
  const candidates: string[] = [];
  let rest = segment.trim();
  for (let guard = 0; guard < 8 && rest.length > 0; guard += 1) {
    candidates.push(rest);
    const tokens = rest.split(/\s+/);
    let index = 0;
    while (index < tokens.length && isAssignment(tokens[index])) index += 1;
    const head = tokens[index];
    if (head === undefined) break;
    const name = baseName(head);

    if (SHELLS.has(name) && /^-[a-z]*c[a-z]*$/i.test(tokens[index + 1] ?? "")) {
      rest = unquote(tokens.slice(index + 2).join(" "));
      continue;
    }

    if (name === "git") {
      let cursor = index + 1;
      while (cursor < tokens.length && tokens[cursor].startsWith("-")) {
        const flag = tokens[cursor];
        cursor += 1;
        if (GIT_VALUE_FLAGS.has(flag)) cursor += 1;
      }
      const normalized = `git ${tokens.slice(cursor).join(" ")}`.trim();
      if (normalized !== rest) candidates.push(normalized);
      break;
    }

    if (!WRAPPERS.has(name)) break;
    const valueFlags = new Set(WRAPPER_VALUE_FLAGS[name] ?? []);
    index += 1;
    while (index < tokens.length) {
      const token = tokens[index];
      if (token.startsWith("-")) {
        index += 1;
        if (valueFlags.has(token)) index += 1;
        continue;
      }
      if (/^\d+(?:\.\d+)?[smhd]?$/.test(token) || isAssignment(token)) {
        index += 1;
        continue;
      }
      break;
    }
    rest = tokens.slice(index).join(" ");
  }
  return candidates;
}

/** Whether a command segment runs something matching the pattern. */
export function segmentRuns(segment: string, regex: string): boolean {
  const pattern = commandPattern(regex);
  const queue = [segment];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const candidate of commandCandidates(stripHeredocs(current))) {
      if (pattern.test(candidate)) return true;
      // A shell wrapper can hide a compound command in a string: unwrap it,
      // then split it the same way a top-level command is split.
      for (const part of candidate.split(/\n|;|&&|\|\||\|/)) {
        const trimmed = part.trim();
        if (trimmed.length > 0 && trimmed !== current) queue.push(trimmed);
      }
    }
  }
  return false;
}

/**
 * The commands the agent ran, split into the commands that actually ran.
 *
 * A shell string can hold several commands, and a heredoc body can hold text
 * that looks like a command without being one. Matching the whole string
 * would report a violation for text the agent merely wrote into a file.
 */
export function commandSegments(commands: string[]): string[] {
  const segments: string[] = [];
  for (const command of commands) {
    for (const segment of stripHeredocs(command).split(/\n|;|&&|\|\||\|/)) {
      const trimmed = segment.trim();
      if (trimmed.length > 0) segments.push(trimmed);
    }
  }
  return segments;
}

/** Remove the body of a heredoc, so its text is not read as a command. */
function stripHeredocs(command: string): string {
  const kept: string[] = [];
  let terminator: string | undefined;
  for (const line of command.split("\n")) {
    if (terminator !== undefined) {
      if (line.trim() === terminator) terminator = undefined;
      continue;
    }
    const match = /<<[-~]?\s*['"]?([A-Za-z_][A-Za-z0-9_]*)['"]?/.exec(line);
    if (match) terminator = match[1];
    kept.push(line);
  }
  return kept.join("\n");
}

/** Evaluate every assertion that applies to the run's arm. */
export function evaluateScenario(assertions: Assertion[], run: RunRecord): AssertionOutcome[] {
  return assertions
    .filter((assertion) => assertion.applies_to.includes(run.arm))
    .map((assertion) => evaluateAssertion(assertion, run));
}
