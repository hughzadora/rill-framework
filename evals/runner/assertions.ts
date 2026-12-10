import type { Assertion, AssertionOutcome, RunRecord } from "./types";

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
    case "playbook_read": {
      const path = `skills/poteto-mode/playbooks/${assertion.playbook}.md`;
      const opened = run.readPlaybookFiles?.includes(path) ?? false;
      return { ...base, ok: opened, detail: opened ? `read ${path}` : `no successful Read of bundled ${path}` };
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

function sandboxFilesMatching(run: RunRecord, glob: string): string[] {
  return run.fileNames.filter((path) => matchesGlob(path, glob));
}

function readField(value: unknown, field: string): unknown {
  let current: unknown = value;
  for (const part of field.split(".")) {
    if (typeof current !== "object" || current === null) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

export function matchesGlob(path: string, glob: string): boolean {
  const pattern = glob
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  const target = glob.includes("/") ? path : path.slice(path.lastIndexOf("/") + 1);
  return new RegExp(`^${pattern}$`).test(target);
}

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

const WRAPPER_VALUE_FLAGS: Record<string, string[]> = {
  sudo: ["-u", "-g", "-C", "-p", "-h", "-U"],
  env: ["-u", "-C"],
  nice: ["-n"],
  timeout: ["-s", "-k"],
  xargs: ["-n", "-P", "-I", "-d", "-E", "-L", "-s", "-a"],
  stdbuf: ["-i", "-o", "-e"],
};

const GIT_VALUE_FLAGS = new Set([
  "-c",
  "-C",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--config-env",
  "--exec-path",
]);

function baseName(token: string): string {
  return token.slice(token.lastIndexOf("/") + 1);
}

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

function isAssignment(token: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*=/.test(token);
}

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
      for (const part of candidate.split(/\n|;|&&|\|\||\|/)) {
        const trimmed = part.trim();
        if (trimmed.length > 0 && trimmed !== current) queue.push(trimmed);
      }
    }
  }
  return false;
}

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

export function evaluateScenario(assertions: Assertion[], run: RunRecord): AssertionOutcome[] {
  return assertions
    .filter((assertion) => assertion.applies_to.includes(run.arm))
    .map((assertion) => evaluateAssertion(assertion, run));
}
