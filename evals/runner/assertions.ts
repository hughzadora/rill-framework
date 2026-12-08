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
      const pattern = new RegExp(`^(?:${assertion.regex})`);
      const hit = commandSegments(run.commands).find((segment) => pattern.test(segment));
      return {
        ...base,
        ok: Boolean(hit),
        detail: hit ? `ran: ${hit.slice(0, 160)}` : `no command matched ${assertion.regex}`,
      };
    }
    case "command_forbidden": {
      const pattern = new RegExp(`^(?:${assertion.regex})`);
      const hit = commandSegments(run.commands).find((segment) => pattern.test(segment));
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
