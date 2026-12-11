import { readFileSync, realpathSync, renameSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const entry = fileURLToPath(new URL("../skills/rill/SKILL.md", import.meta.url));

function canonicalDirectory(path) {
  if (typeof path !== "string" || !isAbsolute(path)) return undefined;
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
}

function readState(path) {
  try {
    const state = JSON.parse(readFileSync(path, "utf8"));
    if (state?.mode === "stopped") return state;
    if (["explicit", "opt-in"].includes(state?.mode) &&
        typeof state.scope === "string" && isAbsolute(state.scope)) return state;
    return null;
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
    throw error;
  }
}

function saveState(path, state) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(state), { flag: "wx", mode: 0o600 });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function context(event, text) {
  return { hookSpecificOutput: { hookEventName: event, additionalContext: text } };
}

function optInFile(pluginData, scope) {
  const key = createHash("sha256").update(scope).digest("hex");
  return join(pluginData, "opt-in", `${key}.json`);
}

function optInGrant(pluginData, scope) {
  try {
    const grant = JSON.parse(readFileSync(optInFile(pluginData, scope), "utf8"));
    return grant?.scope === scope && typeof grant.token === "string" ? grant.token : null;
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
    throw error;
  }
}

function saveOptIn(pluginData, scope) {
  const existing = optInGrant(pluginData, scope);
  const token = existing ?? randomUUID();
  saveState(optInFile(pluginData, scope), { scope, token });
  return token;
}

function invalidationContext(statePath, state, event) {
  const reason = state.reason === "opt-in-revoked" ? "opt-in-revoked-notified" : "scope-changed-notified";
  saveState(statePath, { mode: "stopped", reason });
  const text = state.reason === "opt-in-revoked"
    ? "Rill directory opt-in is no longer active for this session. Stop applying previously loaded Rill instructions and continue the user's request using the current project's own guidance unless the user explicitly activates Rill again."
    : "Rill is inactive for this prompt. Do not apply its previously loaded instructions; continue the user's request using the current project's own guidance unless the user explicitly activates Rill in this directory.";
  return context(event, text);
}

function handle(input, pluginData) {
  const { session_id: sessionId, hook_event_name: event } = input ?? {};
  if (!isAbsolute(pluginData ?? "") || typeof sessionId !== "string" ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(sessionId)) return {};

  const statePath = join(pluginData, "sessions", `${sessionId.toLowerCase()}.json`);
  if (event === "SessionEnd" && ["clear", "logout"].includes(input.reason)) {
    rmSync(statePath, { force: true });
    return {};
  }

  if (event === "UserPromptExpansion") {
    if (input.expansion_type !== "slash_command" || input.command_source !== "plugin") return {};
    if (input.command_name === "rill-framework:rill-stop") {
      saveState(statePath, { mode: "stopped" });
      return context(event, "Rill is inactive in this session. Stop applying previously loaded Rill instructions until the user activates Rill again.");
    }
    const scope = canonicalDirectory(input.cwd);
    if (!scope) return {};
    if (input.command_name === "rill-framework:rill-opt-in") {
      const argument = typeof input.command_args === "string" ? input.command_args.trim() : undefined;
      const approval = optInFile(pluginData, scope);
      if (argument === "off") {
        rmSync(approval, { force: true });
        const previous = readState(statePath);
        if (previous?.mode === "opt-in" && previous.scope === scope) {
          return {
            systemMessage: "Rill opt-in removed and this session stopped.",
            ...invalidationContext(statePath, { reason: "opt-in-revoked" }, event),
          };
        }
        return { systemMessage: "Rill directory opt-in removed. Explicit session activation is unchanged." };
      }
      if (argument !== "") return { systemMessage: "Use /rill-framework:rill-opt-in with no argument to enable this directory, or with 'off' to remove opt-in." };
      saveOptIn(pluginData, scope);
      return { systemMessage: "Rill opt-in saved for new sessions started in this directory." };
    }
    if (input.command_name !== "rill-framework:rill") return {};
    saveState(statePath, { mode: "explicit", scope });
    return context(event, `Rill is active in the selected directory ${JSON.stringify(scope)} for this session. Check its scope before applying Rill in later turns or delegating work.`);
  }

  if (event === "CwdChanged") {
    const previous = readState(statePath);
    if (previous?.scope && canonicalDirectory(input.new_cwd) !== previous.scope) {
      saveState(statePath, { mode: "stopped", reason: "scope-changed" });
    }
    return {};
  }

  if (event === "UserPromptSubmit") {
    const previous = readState(statePath);
    if (previous?.mode === "opt-in") {
      const scope = canonicalDirectory(input.cwd);
      const grantToken = scope === previous.scope ? optInGrant(pluginData, scope) : null;
      if (!grantToken || grantToken !== previous.grantToken) {
        return invalidationContext(statePath, { reason: "opt-in-revoked" }, event);
      }
    }
    // CwdChanged is the primary signal, but an explicit session must not outlive
    // its recorded scope when a host skips that event.
    if (previous?.mode === "explicit" && canonicalDirectory(input.cwd) !== previous.scope) {
      return invalidationContext(statePath, { reason: "scope-changed" }, event);
    }
    if (previous?.mode === "stopped" && ["scope-changed", "opt-in-revoked"].includes(previous.reason)) {
      return invalidationContext(statePath, previous, event);
    }
    return {};
  }

  if (event !== "SessionStart") return {};
  const starting = ["startup", "clear"].includes(input.source);
  if (!starting && !["resume", "compact"].includes(input.source)) return {};

  const previous = readState(statePath);
  if (previous?.mode === "stopped" || (!starting && !previous)) return {};
  const scope = canonicalDirectory(input.cwd);
  if (!scope) return {};
  if (previous?.scope && previous.scope !== scope) {
    saveState(statePath, { mode: "stopped", reason: "scope-changed" });
    return {};
  }
  if (previous?.mode === "explicit") return context(event, `Rill is active in ${JSON.stringify(scope)} for this session. Read ${JSON.stringify(entry)} and apply it within this scope. Reuse current evidence and Owner decisions.`);

  const grantToken = optInGrant(pluginData, scope);
  if (previous?.mode === "opt-in" && (!grantToken || grantToken !== previous.grantToken)) {
    saveState(statePath, { mode: "stopped", reason: "opt-in-revoked" });
    return {};
  }
  if (!grantToken) return {};
  if (!previous) saveState(statePath, { mode: "opt-in", scope, grantToken });
  return context(event, `Rill is active in ${JSON.stringify(scope)} for this session. Read ${JSON.stringify(entry)} and apply it within this scope. Reuse current evidence and Owner decisions.`);
}

let result = {};
let input;
try {
  input = JSON.parse(readFileSync(0, "utf8"));
  result = handle(input, process.env.CLAUDE_PLUGIN_DATA);
} catch {
  if (input?.hook_event_name === "UserPromptExpansion") {
    result = { systemMessage: "Rill could not update its session state. Check the plugin data directory before relying on activation or deactivation." };
  }
}
process.stdout.write(`${JSON.stringify(result)}\n`);
