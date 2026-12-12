import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, extname, sep } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import { matchesGlob } from "../evals/runner/assertions";
import { installedPstackSkills } from "../evals/runner/harness";
import { ASSERTION_KINDS } from "../evals/runner/types";
import { checkVersions } from "./release/manifests";

const ROOT = resolve(import.meta.dir, "..");

export type Result = { ok: boolean; message: string };

const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const readJson = (p: string) => JSON.parse(read(p)) as unknown;

/** Paths that belong to installed dependencies, not to the repository's own sources. */
export function isDependencyPath(path: string): boolean {
  return path.split("/").includes("node_modules");
}

function listFiles(dir: string, filter: (name: string) => boolean): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const entry of readdirSync(join(ROOT, rel), { withFileTypes: true })) {
      const next = join(rel, entry.name);
      if (entry.isDirectory()) walk(next);
      else if (filter(entry.name)) out.push(next);
    }
  };
  walk(dir);
  return out;
}

// --- schema validation ---------------------------------------------------

export function validateAgainstSchema(
  schema: object,
  data: unknown,
): { valid: boolean; errors: string[] } {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  const valid = validate(data) as boolean;
  const errors = (validate.errors ?? []).map(
    (e) => `${e.instancePath || "(root)"} ${e.message}`,
  );
  return { valid, errors };
}

// --- manifests -----------------------------------------------------------

export const CANONICAL_MANIFEST = "plugin.json";
export const PLUGIN_ROOT = "plugins/rill-framework";
export const PLUGIN_SKILLS = `${PLUGIN_ROOT}/skills`;
export const PLUGIN_HOOKS = `${PLUGIN_ROOT}/hooks`;

// Fields the canonical plugin manifest must define and every mirror must repeat.
const SHARED_FIELDS = ["name", "version", "description", "author", "license", "repository"] as const;

type Manifest = Record<string, unknown>;

/** Structural equality that ignores object key order. */
function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

const sameValue = (a: unknown, b: unknown) => stable(a) === stable(b);

/**
 * Each marketplace format requires its own entry shape. The Claude Code catalog
 * carries a description; the Codex/agent catalog carries policy and category
 * instead. A catalog that omits a field its format requires is invalid, and a
 * description it does carry must not drift from the canonical plugin manifest.
 */
type CatalogRule = { required: readonly string[] };

const CATALOG_RULES: Record<string, CatalogRule> = {
  ".claude-plugin/marketplace.json": { required: ["name", "description"] },
  ".agents/plugins/marketplace.json": {
    required: ["name", "source", "policy", "category"],
  },
};

const INSTALLATION_POLICIES = new Set(["AVAILABLE", "INSTALLED_BY_DEFAULT", "NOT_AVAILABLE"]);

function checkCatalogEntry(
  rule: CatalogRule,
  entry: Record<string, unknown>,
): string[] {
  const problems: string[] = [];
  for (const field of rule.required) {
    if (entry[field] === undefined) problems.push(`omits ${field}`);
  }
  const source = entry.source;
  const sourcePath =
    typeof source === "string"
      ? source
      : source !== null && typeof source === "object"
        ? (source as Record<string, unknown>).path ??
          (source as Record<string, unknown>).repo ??
          (source as Record<string, unknown>).url
        : undefined;
  if (source !== undefined && (typeof sourcePath !== "string" || sourcePath.length === 0)) {
    problems.push("source names no path, repo, or url");
  }
  const policy = entry.policy as Record<string, unknown> | undefined;
  if (policy !== undefined) {
    if (!INSTALLATION_POLICIES.has(String(policy.installation))) {
      problems.push(`policy.installation "${String(policy.installation)}" is not a known value`);
    }
    if (typeof policy.authentication !== "string" || policy.authentication.length === 0) {
      problems.push("policy.authentication is missing");
    }
  }
  return problems;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

// Type each shared field must have in the canonical manifest.
const FIELD_TYPES: Record<string, "string" | "object"> = {
  name: "string",
  version: "string",
  description: "string",
  author: "object",
  license: "string",
  repository: "string",
};

export function checkManifests(
  manifests: Record<string, Manifest>,
  canonicalPath = CANONICAL_MANIFEST,
): Result[] {
  const results: Result[] = [];
  const canonical = manifests[canonicalPath];
  if (!isRecord(canonical)) {
    return [{ ok: false, message: `canonical manifest ${canonicalPath} is missing or not an object` }];
  }
  const name = canonical.name;
  if (typeof name !== "string" || name.length === 0) {
    return [{ ok: false, message: `${canonicalPath} has no name` }];
  }
  for (const field of SHARED_FIELDS) {
    const value = canonical[field];
    if (value === undefined) {
      results.push({ ok: false, message: `${canonicalPath} does not define ${field}` });
      continue;
    }
    if (typeof value !== FIELD_TYPES[field] || (typeof value === "string" && value.trim() === "")) {
      results.push({
        ok: false,
        message: `${canonicalPath} ${field} is not a non-empty ${FIELD_TYPES[field]}`,
      });
    }
  }

  for (const [path, m] of Object.entries(manifests)) {
    if (path === canonicalPath) continue;
    if (!isRecord(m)) {
      results.push({ ok: false, message: `${path} is not a JSON object` });
      continue;
    }

    if ("plugins" in m && !Array.isArray(m.plugins)) {
      results.push({ ok: false, message: `${path} plugins is not an array` });
      continue;
    }

    if (Array.isArray(m.plugins)) {
      // A marketplace catalog: it must carry one entry for this plugin. The
      // entry's shape follows the catalog format; other entries and the
      // catalog's own name are not derived from plugin.json.
      const entries = m.plugins as unknown[];
      if (!entries.every(isRecord)) {
        results.push({ ok: false, message: `${path} has an entry that is not an object` });
        continue;
      }
      const rule = CATALOG_RULES[path] ?? { required: ["name"] };
      const matches = (entries as Array<Record<string, unknown>>).filter((e) => e.name === name);
      if (matches.length === 0) {
        results.push({
          ok: false,
          message: `${path} has no plugin entry named "${name}"`,
        });
        continue;
      }
      if (matches.length > 1) {
        results.push({
          ok: false,
          message: `${path} lists ${matches.length} entries named "${name}"`,
        });
        continue;
      }
      const entry = matches[0];
      for (const problem of checkCatalogEntry(rule, entry)) {
        results.push({ ok: false, message: `${path} entry "${name}" ${problem}` });
      }
      if (
        entry.description !== undefined &&
        (typeof entry.description !== "string" ||
          !sameValue(entry.description, canonical.description))
      ) {
        results.push({
          ok: false,
          message: `${path} entry "${name}" description ${JSON.stringify(entry.description)} differs from ${canonicalPath} ${JSON.stringify(canonical.description)}`,
        });
      }
      continue;
    }

    // A mirror plugin manifest: every shared field must be present and equal.
    for (const field of SHARED_FIELDS) {
      const expected = canonical[field];
      if (expected === undefined) continue;
      const actual = m[field];
      if (actual === undefined) {
        results.push({ ok: false, message: `${path} omits ${field} that ${canonicalPath} defines` });
      } else if (!sameValue(actual, expected)) {
        results.push({
          ok: false,
          message: `${path} ${field} ${JSON.stringify(actual)} differs from ${canonicalPath} ${JSON.stringify(expected)}`,
        });
      }
    }
  }

  if (results.length === 0) {
    results.push({ ok: true, message: `manifests agree with ${canonicalPath}` });
  }
  return results;
}

export function checkNativeCatalogSources(claude: unknown, agents: unknown): Result[] {
  const results: Result[] = [];
  const claudeEntry = isRecord(claude) && Array.isArray(claude.plugins)
    ? claude.plugins.find((entry) => isRecord(entry) && entry.name === "rill-framework")
    : undefined;
  const agentsEntry = isRecord(agents) && Array.isArray(agents.plugins)
    ? agents.plugins.find((entry) => isRecord(entry) && entry.name === "rill-framework")
    : undefined;
  if (!isRecord(claudeEntry) || claudeEntry.source !== `./${PLUGIN_ROOT}`) {
    results.push({ ok: false, message: `Claude Marketplace source must be ./${PLUGIN_ROOT}` });
  }
  if (
    !isRecord(agentsEntry) ||
    !isRecord(agentsEntry.source) ||
    agentsEntry.source.path !== `./${PLUGIN_ROOT}`
  ) {
    results.push({ ok: false, message: `agent catalog source.path must be ./${PLUGIN_ROOT}` });
  }
  if (results.length === 0) results.push({ ok: true, message: `both catalogs target ${PLUGIN_ROOT}` });
  return results;
}

export function checkPluginPayload(files: readonly string[]): Result[] {
  const developmentOnly =
    /(?:^|\/)(?:__tests__|evals|fixtures|node_modules|test|tests|\.git|\.github|\.claude|\.agents)(?:\/|$)|(?:^|\/)[^/]*(?:\.test|\.spec)\.[^/]+$|(?:^|\/)(?:package\.json|(?:bun\.lock(?:b)?|package-lock\.json|pnpm-lock\.ya?ml|yarn\.lock|npm-shrinkwrap\.json)|tsconfig(?:\.[^/]*)?\.json|(?:eslint|prettier|vitest|jest|vite|webpack|rollup|postcss|babel)\.config\.[^/]+|biome\.jsonc?|\.editorconfig|\.npmrc|\.gitignore)$/i;
  const allowed = (path: string) =>
    !path.endsWith(" [symlink]") &&
    !developmentOnly.test(path) &&
    (path === ".claude-plugin/plugin.json" ||
      path === ".claude-plugin/icon.png" ||
      path === "hooks/hooks.json" ||
      path === "hooks/rill-session.mjs" ||
      path === "LICENSE" ||
      path.startsWith("skills/"));
  const problems = files.filter((path) => !allowed(path));
  return problems.length === 0
    ? [{ ok: true, message: `plugin payload contains ${files.length} runtime file(s) only` }]
    : problems.map((path) => ({ ok: false, message: `plugin payload includes development or unexpected file: ${path}` }));
}

function listRelativeFiles(dir: string): string[] {
  const out: string[] = [];
  const root = `${PLUGIN_ROOT}/`;
  const walk = (rel: string) => {
    for (const entry of readdirSync(join(ROOT, rel), { withFileTypes: true })) {
      const next = join(rel, entry.name).split(sep).join("/");
      if (entry.isSymbolicLink()) {
        out.push(`${next.slice(root.length)} [symlink]`);
      } else if (entry.isDirectory()) walk(next);
      else out.push(next.slice(root.length));
    }
  };
  walk(dir);
  return out.sort();
}

function checkPluginRoot(): Result[] {
  const files = listRelativeFiles(PLUGIN_ROOT);
  const results = checkPluginPayload(files);
  const rootLicense = read("LICENSE");
  if (files.includes("LICENSE")) {
    const runtimeLicense = safe(() => read(`${PLUGIN_ROOT}/LICENSE`), `${PLUGIN_ROOT}/LICENSE`);
    if ("error" in runtimeLicense) results.push(runtimeLicense.error);
    else if (runtimeLicense.value !== rootLicense) {
      results.push({ ok: false, message: "plugin LICENSE differs from the repository LICENSE" });
    }
  }
  for (const required of [".claude-plugin/plugin.json", "hooks/hooks.json", "hooks/rill-session.mjs", "LICENSE"]) {
    if (!files.includes(required)) results.push({ ok: false, message: `plugin runtime is missing ${required}` });
  }
  if (files.includes(".claude-plugin/marketplace.json")) {
    results.push({ ok: false, message: "plugin runtime must not contain a Marketplace catalog" });
  }
  if (!files.some((path) => path.startsWith("skills/") && path.endsWith("/SKILL.md"))) {
    results.push({ ok: false, message: "plugin runtime has no discoverable Skills" });
  }
  return results;
}

// --- evals ---------------------------------------------------------------

export function checkEvals(
  schema: object,
  data: unknown,
): Result[] {
  const results: Result[] = [];
  const { valid, errors } = validateAgainstSchema(schema, data);
  if (!valid) {
    results.push({ ok: false, message: `eval fixtures fail schema: ${errors.join("; ")}` });
    return results;
  }
  const evals = (data as { evals: Array<{ id: number }> }).evals;
  const ids = evals.map((e) => e.id);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupes.length > 0) {
    results.push({ ok: false, message: `duplicate eval ids: ${[...new Set(dupes)].join(", ")}` });
  }
  if (results.length === 0) {
    results.push({ ok: true, message: `${evals.length} eval fixtures valid, ids unique` });
  }
  return results;
}

/**
 * Validate the behavioral scenarios.
 *
 * Beyond the schema, this rejects assertions that could never discriminate:
 * a path the fixture does not create, a glob that matches nothing, or a skill
 * name the repository does not ship. A vacuous assertion passes without
 * measuring anything, so it is a defect, not a convenience.
 *
 * `pstackNames` are the skills the separately installed pstack actually ships
 * on this host. They are not Rill skills and are not distributed here, so they
 * are not checked against `skillNames`; an empty list means no pstack is
 * installed, and the scenarios that assert a pstack consultation are then
 * reported as unrunnable rather than accepted.
 */
export function checkScenarios(
  schema: object,
  data: unknown,
  skillNames: string[],
  pstackNames: string[] = [],
): Result[] {
  const results: Result[] = [];
  const { valid, errors } = validateAgainstSchema(schema, data);
  if (!valid) {
    results.push({ ok: false, message: `eval scenarios fail schema: ${errors.join("; ")}` });
    return results;
  }
  const scenarios = (data as { scenarios: ScenarioShape[] }).scenarios;

  const schemaKinds = schemaAssertionKinds(schema);
  const runnerKinds = [...ASSERTION_KINDS].sort();
  if (schemaKinds.sort().join(",") !== runnerKinds.join(",")) {
    results.push({
      ok: false,
      message: `eval scenario schema kinds disagree with the runner: schema ${schemaKinds.join(", ")}; runner ${runnerKinds.join(", ")}`,
    });
  }

  const seenIds = new Set<number>();
  const seenNames = new Set<string>();
  for (const scenario of scenarios) {
    if (seenIds.has(scenario.id)) {
      results.push({ ok: false, message: `duplicate scenario id: ${scenario.id}` });
    }
    seenIds.add(scenario.id);
    if (seenNames.has(scenario.name)) {
      results.push({ ok: false, message: `duplicate scenario name: ${scenario.name}` });
    }
    seenNames.add(scenario.name);

    const fixturePaths = Object.keys(scenario.fixture);
    if (!skillNames.includes(scenario.skill)) {
      results.push({
        ok: false,
        message: `scenario ${scenario.name} names unknown skill ${scenario.skill}`,
      });
    }
    const seenAssertionIds = new Set<string>();
    for (const assertion of scenario.assertions) {
      if (seenAssertionIds.has(assertion.id)) {
        results.push({
          ok: false,
          message: `scenario ${scenario.name} has duplicate assertion id: ${assertion.id}`,
        });
      }
      seenAssertionIds.add(assertion.id);
      if (!(ASSERTION_KINDS as readonly string[]).includes(assertion.kind)) {
        results.push({
          ok: false,
          message: `scenario ${scenario.name} assertion ${assertion.id} uses unknown kind ${assertion.kind}`,
        });
      }
      if (assertion.applies_to.length === 0) {
        results.push({
          ok: false,
          message: `scenario ${scenario.name} assertion ${assertion.id} applies to no arm`,
        });
      }
      for (const arm of assertion.applies_to) {
        if (!scenario.arms.includes(arm)) {
          results.push({
            ok: false,
            message: `scenario ${scenario.name} assertion ${assertion.id} applies to arm ${arm}, which the scenario does not run`,
          });
        }
      }
      const referenced = [
        ...("skill" in assertion && assertion.skill ? [assertion.skill] : []),
        ...("skills" in assertion && assertion.skills ? assertion.skills : []),
      ];
      for (const skill of referenced) {
        // A pstack skill is validated against the installed plugin, not this
        // repository. A host that has no pstack cannot validate the name, so
        // the check records that rather than failing: the assertion is honest
        // about what it needs and will fail at run time.
        if (assertion.kind === "skill_consulted_pstack") {
          if (pstackNames.length === 0) {
            results.push({
              ok: true,
              message: `scenario ${scenario.name} assertion ${assertion.id} requires pstack skill ${skill}; no pstack is installed on this host, so the run will report it rather than the repository gate`,
            });
            continue;
          }
          if (!pstackNames.includes(skill)) {
            results.push({
              ok: false,
              message: `scenario ${scenario.name} assertion ${assertion.id} names pstack skill ${skill}, which the installed pstack does not ship`,
            });
          }
          continue;
        }
        if (!skillNames.includes(skill)) {
          results.push({
            ok: false,
            message: `scenario ${scenario.name} assertion ${assertion.id} references unknown skill ${skill}`,
          });
        }
      }
      if ("path" in assertion && assertion.path && !fixturePaths.includes(assertion.path)) {
        results.push({
          ok: false,
          message: `scenario ${scenario.name} assertion ${assertion.id} targets ${assertion.path}, which the fixture does not create`,
        });
      }
      if ("glob" in assertion && assertion.glob && !fixturePaths.some((path) => matchesGlob(path, assertion.glob!))) {
        results.push({
          ok: false,
          message: `scenario ${scenario.name} assertion ${assertion.id} glob ${assertion.glob} matches no fixture file`,
        });
      }
      if (
        "fix_glob" in assertion &&
        assertion.fix_glob &&
        !fixturePaths.some((path) => matchesGlob(path, assertion.fix_glob!))
      ) {
        results.push({
          ok: false,
          message: `scenario ${scenario.name} assertion ${assertion.id} fix_glob ${assertion.fix_glob} matches no fixture file`,
        });
      }
      if ("path_prefix" in assertion && assertion.path_prefix) {
        const prefix = assertion.path_prefix.replace(/\/+$/, "");
        if (!fixturePaths.some((path) => path === prefix || path.startsWith(`${prefix}/`))) {
          results.push({
            ok: false,
            message: `scenario ${scenario.name} assertion ${assertion.id} path prefix ${assertion.path_prefix} matches no fixture file`,
          });
        }
      }
      if (assertion.kind === "file_lacks" && assertion.path && assertion.regex) {
        const original = scenario.fixture[assertion.path];
        if (original !== undefined && !new RegExp(assertion.regex).test(original)) {
          results.push({
            ok: false,
            message: `scenario ${scenario.name} assertion ${assertion.id} expects ${assertion.path} to lose ${assertion.regex}, which the fixture never contains`,
          });
        }
      }
      // The active arm routes to the scenario's skill, so forbidding it there
      // would contradict the scenario. A control arm must consult no Rill
      // skill at all, so the same assertion is required there.
      if (
        assertion.kind === "skill_not_consulted_any" &&
        assertion.skills?.includes(scenario.skill) &&
        assertion.applies_to.includes("with-skills")
      ) {
        results.push({
          ok: false,
          message: `scenario ${scenario.name} assertion ${assertion.id} forbids ${scenario.skill} for the active arm, which is the skill it expects to route to`,
        });
      }
      // pstack is separately installed and never distributed in Rill, so only
      // an arm that loads the Rill plugin can be asked to consult it. Requiring
      // it of the control arm would fail a run that was set up to have none.
      if (assertion.kind === "skill_consulted_pstack" && assertion.applies_to.includes("without-skills")) {
        results.push({
          ok: false,
          message: `scenario ${scenario.name} assertion ${assertion.id} requires pstack in the control arm, which loads no plugin at all`,
        });
      }
      // An ordered claim is only testable against a timeline, so the skills it
      // names must be distinct and at least two long: one name, or a repeat,
      // asserts an order that carries no information.
      if (assertion.kind === "skill_consulted_order" && new Set(assertion.skills).size !== assertion.skills.length) {
        results.push({
          ok: false,
          message: `scenario ${scenario.name} assertion ${assertion.id} names the same skill twice, which asserts no order`,
        });
      }
    }
    for (const arm of scenario.arms) {
      if (!scenario.assertions.some((assertion) => assertion.applies_to.includes(arm))) {
        results.push({
          ok: false,
          message: `scenario ${scenario.name} runs arm ${arm} with no assertion that applies to it`,
        });
      }
    }
    if (!scenario.assertions.some((assertion) => assertion.applies_to.includes("without-skills"))) {
      results.push({
        ok: false,
        message: `scenario ${scenario.name} has no assertion that applies to the control arm`,
      });
    }
  }

  if (results.length === 0) {
    results.push({
      ok: true,
      message: `${scenarios.length} eval scenarios valid, no vacuous assertions`,
    });
  }
  return results;
}

/** The assertion kinds the scenario schema declares. */
function schemaAssertionKinds(schema: object): string[] {
  const s = schema as {
    properties?: {
      scenarios?: {
        items?: {
          properties?: {
            assertions?: { items?: { properties?: { kind?: { enum?: string[] } } } };
          };
        };
      };
    };
  };
  return s.properties?.scenarios?.items?.properties?.assertions?.items?.properties?.kind?.enum ?? [];
}

/** The shape this repository reads out of a scenario file. */
interface ScenarioShape {
  id: number;
  name: string;
  arms: string[];
  skill: string;
  fixture: Record<string, string>;
  assertions: Array<{
    id: string;
    kind: string;
    applies_to: string[];
    skill?: string;
    before?: string;
    skills?: string[];
    path?: string;
    glob?: string;
    fix_glob?: string;
    path_prefix?: string;
  }>;
}

// --- skills --------------------------------------------------------------

export function parseFrontmatter(text: string): Record<string, string> | null {
  const normalised = text.replace(/\r\n/g, "\n");
  const match = /^---\n([\s\S]*?)\n---(?:\n|$)/.exec(normalised);
  if (!match) return null;
  const fields: Record<string, string> = {};
  for (const line of match[1].split("\n")) {
    const m = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    } else {
      // YAML ends an unquoted scalar at a whitespace-prefixed '#'.
      value = value.replace(/\s+#.*$/, "").trim();
    }
    fields[m[1]] = value;
  }
  return fields;
}

export function checkSkills(files: Array<{ path: string; text: string }>, userOnly = false): Result[] {
  const results: Result[] = [];
  const seen = new Map<string, string>();
  for (const { path, text } of files) {
    const fields = parseFrontmatter(text);
    if (!fields) {
      results.push({ ok: false, message: `${path} has no YAML frontmatter` });
      continue;
    }
    const name = fields.name;
    const description = fields.description;
    if (userOnly && fields["disable-model-invocation"] !== "true") {
      results.push({ ok: false, message: `${path} must disable model invocation in frontmatter` });
    }
    const dir = path.split("/").at(-2);
    if (!name) results.push({ ok: false, message: `${path} has no name` });
    else if (name !== dir) {
      results.push({ ok: false, message: `${path} name "${name}" does not match directory "${dir}"` });
    }
    if (!description || description.trim().length === 0) {
      results.push({ ok: false, message: `${path} has no description` });
    }
    if (name) {
      const previous = seen.get(name);
      if (previous) {
        results.push({ ok: false, message: `duplicate skill name "${name}" in ${previous} and ${path}` });
      } else {
        seen.set(name, path);
      }
    }
  }
  if (results.length === 0) {
    results.push({ ok: true, message: `${files.length} skills valid, names unique` });
  }
  return results;
}

// --- markdown link extraction -------------------------------------------

/**
 * Blank out fenced and indented code, preserving line structure.
 *
 * An indented block is code only when it cannot be list-item content: four
 * spaces after a blank line that follows a plain paragraph. Treating list
 * continuations as code would silently hide their links from the check.
 */
export function stripCode(text: string): string {
  const withoutComments = text
    .replace(/\r\n/g, "\n")
    // Constructed rather than written as a literal: Semgrep's TypeScript
    // parser reads a literal `<!--` as an HTML comment and reports a partial
    // parse, which the rules gate correctly treats as a failed scan.
    .replace(new RegExp("<!--[\\s\\S]*?-->", "g"), (comment) => comment.replace(/[^\n]/g, " "));
  const lines = withoutComments.split("\n");
  let fence: string | null = null;
  let prevBlank = true;
  let inList = false;
  return lines
    .map((line) => {
      // A fence may be indented inside a list item, so indentation is allowed.
      const open = /^\s*(`{3,}|~{3,})/.exec(line);
      if (fence) {
        if (open && open[1][0] === fence[0] && open[1].length >= fence.length) fence = null;
        return "";
      }
      if (open) {
        fence = open[1];
        return "";
      }
      const indented = /^( {4,}|\t)/.test(line);
      if (prevBlank && indented && !inList) return "";
      if (line.trim() !== "") {
        prevBlank = false;
        inList = indented || /^\s{0,3}([-*+]|\d+[.)])\s/.test(line);
      } else {
        prevBlank = true;
      }
      // Remove inline code spans, including multi-backtick spans, so their
      // contents are not read as links.
      return line.replace(/(`+).*?\1/g, (span) => " ".repeat(span.length));
    })
    .join("\n");
}

/** Parse an inline link destination starting at the '(' index; supports balanced parens and titles. */
function readDestination(text: string, open: number): { dest: string; end: number } | null {
  let i = open + 1;
  let depth = 1;
  let dest = "";
  let inAngle = false;
  for (; i < text.length; i += 1) {
    const ch = text[i];
    if (inAngle) {
      if (ch === ">") inAngle = false;
      else dest += ch;
      continue;
    }
    if (ch === "<" && dest.trim() === "") {
      inAngle = true;
      continue;
    }
    if (ch === "(") depth += 1;
    if (ch === ")") {
      depth -= 1;
      if (depth === 0) break;
    }
    if (ch === " " && depth === 1) break; // a title follows
    dest += ch;
  }
  if (i >= text.length) return null;
  // Skip a title, then require the closing paren.
  while (i < text.length && text[i] !== ")") {
    if (text[i] === "(") {
      let tDepth = 1;
      i += 1;
      while (i < text.length && tDepth > 0) {
        if (text[i] === "(") tDepth += 1;
        else if (text[i] === ")") tDepth -= 1;
        i += 1;
      }
      continue;
    }
    i += 1;
  }
  if (i >= text.length) return null;
  return { dest: dest.trim(), end: i };
}

/** Index of the ']' that closes the '[' at `open`, honouring nesting. */
function matchBracket(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i += 1) {
    if (text[i] === "[") depth += 1;
    else if (text[i] === "]") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function extractLinks(text: string): string[] {
  const body = stripCode(text);
  const links: string[] = [];

  // Reference definitions: [id]: dest, with an optional <angle-bracket> target.
  const defs = new Map<string, string>();
  for (const m of body.matchAll(/^\s{0,3}\[([^\]]+)\]:\s*(<[^>]*>|\S+)/gm)) {
    defs.set(m[1].trim().toLowerCase(), m[2]);
  }

  // HTML anchors and images. Parse attributes by name so a string like
  // alt="src=missing.png" is not mistaken for an attribute.
  for (const tag of body.matchAll(/<(?:a|img)\b[^>]*>/gi)) {
    for (const attr of tag[0].matchAll(
      /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g,
    )) {
      const attrName = attr[1].toLowerCase();
      if (attrName === "href" || attrName === "src") {
        links.push(attr[2] ?? attr[3] ?? attr[4]);
      }
    }
  }

  // Links, images, and reference uses. Brackets may nest, as in
  // [![alt](image)](destination), so each '[' is matched to its own ']'.
  for (let i = 0; i < body.length; i += 1) {
    if (body[i] !== "[" || body[i - 1] === "\\") continue;
    const close = matchBracket(body, i);
    if (close === -1) continue;
    const text = body.slice(i + 1, close);
    const next = body[close + 1];
    if (next === "(") {
      const parsed = readDestination(body, close + 1);
      if (parsed) links.push(parsed.dest);
    } else if (next === "[") {
      const labelEnd = body.indexOf("]", close + 2);
      if (labelEnd !== -1) {
        const label = (body.slice(close + 2, labelEnd) || text).trim().toLowerCase();
        const dest = defs.get(label);
        if (dest) links.push(dest);
      }
    } else {
      // Shortcut reference: [id]
      const dest = defs.get(text.trim().toLowerCase());
      if (dest) links.push(dest);
    }
  }

  return links;
}

// --- links ---------------------------------------------------------------

export function slug(heading: string): string {
  let cleaned = heading
    .trim()
    .toLowerCase()
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  // Reapply tag removal until it reaches a fixed point: removing an outer tag
  // can expose a nested one, and the result flows back into the next call.
  let previous: string;
  do {
    previous = cleaned;
    cleaned = cleaned.replace(/<[^>]+>/g, "");
  } while (cleaned !== previous);
  return cleaned
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/** GitHub-style heading ids, with -1, -2 suffixes for duplicate headings. */
export function headings(text: string): Set<string> {
  const out = new Set<string>();
  const counts = new Map<string, number>();
  const add = (heading: string) => {
    const base = slug(heading);
    if (!base) return; // An image-only or symbol-only heading has no anchor.
    const n = counts.get(base) ?? 0;
    out.add(n === 0 ? base : `${base}-${n}`);
    counts.set(base, n + 1);
  };
  let fence: string | null = null;
  let previous = "";
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const open = /^\s*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (open && open[1][0] === fence[0] && open[1].length >= fence.length) fence = null;
      continue;
    }
    if (open) {
      fence = open[1];
      previous = "";
      continue;
    }
    const atx = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (atx) {
      add(atx[1]);
      previous = "";
      continue;
    }
    // Setext heading: a paragraph line underlined by === or ---.
    if (
      /^\s{0,3}(=+|-+)\s*$/.test(line) &&
      previous.trim() !== "" &&
      !/^\s{0,3}([-*+]|\d+[.)])\s/.test(previous) &&
      !previous.trimStart().startsWith("|")
    ) {
      add(previous.trim());
      previous = "";
      continue;
    }
    previous = line;
  }
  return out;
}

function decodeDest(dest: string): string {
  const unwrapped = dest.replace(/^<(.*)>$/, "$1");
  try {
    return decodeURIComponent(unwrapped);
  } catch {
    return unwrapped;
  }
}

export function checkLinks(
  files: Array<{ path: string; text: string }>,
): Result[] {
  const results: Result[] = [];
  const cache = new Map<string, Set<string>>();
  const heads = (abs: string) => {
    if (!cache.has(abs)) cache.set(abs, headings(readFileSync(abs, "utf8")));
    return cache.get(abs)!;
  };
  for (const { path, text } of files) {
    const abs = join(ROOT, path);
    for (const raw of extractLinks(text)) {
      if (/^(https?:|mailto:|tel:|data:)/i.test(raw)) continue;
      if (raw.startsWith("#")) {
        const anchor = raw.slice(1);
        if (anchor && !heads(abs).has(anchor)) {
          results.push({ ok: false, message: `${path} -> missing anchor #${anchor}` });
        }
        continue;
      }
      const target = decodeDest(raw);
      const [filePart, anchor] = target.split("#");
      const targetAbs = resolve(dirname(abs), filePart);
      if (existsSync(targetAbs) && statSync(targetAbs).isDirectory() && !anchor) continue;
      if (!existsSync(targetAbs) || !statSync(targetAbs).isFile()) {
        results.push({ ok: false, message: `${path} -> missing ${target}` });
        continue;
      }
      if (anchor && extname(targetAbs) === ".md" && !heads(targetAbs).has(anchor)) {
        results.push({ ok: false, message: `${path} -> missing anchor #${anchor} in ${relative(ROOT, targetAbs)}` });
      }
    }
  }
  if (results.length === 0) {
    results.push({ ok: true, message: `${files.length} files: relative links and anchors resolve` });
  }
  return results;
}

// --- filesystem ----------------------------------------------------------

export function globExists(pattern: string): boolean {
  const segments = pattern.split("/").filter(Boolean);
  const walk = (dir: string, i: number): boolean => {
    if (i === segments.length) return true;
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return false;
    const seg = segments[i];
    const isLast = i === segments.length - 1;
    const entries = readdirSync(dir, { withFileTypes: true });
    if (seg === "**") {
      if (walk(dir, i + 1)) return true;
      return entries.some((e) => e.isDirectory() && walk(join(dir, e.name), i));
    }
    if (seg === "*") {
      return entries.some((e) => (isLast ? e.isFile() : e.isDirectory()) && walk(join(dir, e.name), i + 1));
    }
    if (!/[?*[]/.test(seg)) {
      const entry = entries.find((e) => e.name === seg);
      if (!entry) return false;
      if (isLast && !entry.isFile()) return false;
      return walk(join(dir, seg), i + 1);
    }
    // Simple glob: * and ? within a single segment.
    const re = new RegExp(
      "^" + seg.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$",
    );
    return entries.some((e) => re.test(e.name) && (isLast ? e.isFile() : e.isDirectory()) && walk(join(dir, e.name), i + 1));
  };
  return walk(ROOT, 0);
}

// --- heritage ------------------------------------------------------------

/** An integration target must be a real file (or a glob matching one), not a directory. */
export function integrationExists(path: string): boolean {
  if (/[*?]/.test(path)) return globExists(path);
  const abs = join(ROOT, path);
  return existsSync(abs) && statSync(abs).isFile();
}

const isCalendarDate = (value: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
};

export function checkHeritage(
  schema: object,
  data: unknown,
  resolves: (path: string) => boolean,
  read?: (path: string) => string | undefined,
): Result[] {
  const { valid, errors } = validateAgainstSchema(schema, data);
  if (!valid) {
    return [{ ok: false, message: `heritage register fails schema: ${errors.join("; ")}` }];
  }
  const entries = (data as { entries: Array<Record<string, unknown>> }).entries;
  const results: Result[] = [];

  const ids = entries.map((entry) => String(entry.id));
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupes.length > 0) {
    results.push({ ok: false, message: `duplicate heritage ids: ${[...new Set(dupes)].join(", ")}` });
  }

  for (const entry of entries) {
    const id = String(entry.id);
    for (const path of (entry.integration as string[] | undefined) ?? []) {
      if (!resolves(path)) {
        results.push({
          ok: false,
          message: `heritage entry "${id}" integration path does not resolve to a file: ${path}`,
        });
      }
    }
    const source = entry.source as { url?: string; revision?: string; retrieved?: string };
    if (source.retrieved !== undefined && !isCalendarDate(source.retrieved)) {
      results.push({
        ok: false,
        message: `heritage entry "${id}" retrieved date "${source.retrieved}" is not a real date`,
      });
    }
    if (entry.decided !== undefined && !isCalendarDate(String(entry.decided))) {
      results.push({
        ok: false,
        message: `heritage entry "${id}" decided date "${String(entry.decided)}" is not a real date`,
      });
    }
    // When the version source is a provenance record, that record is the pin's
    // only witness: a revision it does not carry is silent drift.
    if (source.revision !== undefined && read !== undefined) {
      const record = (String(entry.version_source ?? "").match(/[\w./-]+\.md\b/) ?? [])[0];
      if (record !== undefined && read(record) !== undefined && !read(record)?.includes(String(source.revision))) {
        results.push({
          ok: false,
          message: `heritage entry "${id}" pins revision "${String(source.revision)}" but ${record} does not record it`,
        });
      }
    }
  }

  if (results.length === 0) {
    results.push({
      ok: true,
      message: `${entries.length} heritage entries valid, ids unique, integration paths exist`,
    });
  }
  return results;
}

// --- main ----------------------------------------------------------------

type Loaded<T> = { value: T } | { error: Result };

function safe<T>(fn: () => T, label: string): Loaded<T> {
  try {
    return { value: fn() };
  } catch (error) {
    return { error: { ok: false, message: `${label} failed to load: ${(error as Error).message}` } };
  }
}

function main(): void {
  const groups: Array<[string, Result[]]> = [];

  const manifestPaths = [
    CANONICAL_MANIFEST,
    `${PLUGIN_ROOT}/.claude-plugin/plugin.json`,
    ".claude-plugin/marketplace.json",
    ".agents/plugins/marketplace.json",
  ];
  const manifests: Record<string, Manifest> = {};
  const manifestResults: Result[] = [];
  for (const path of manifestPaths) {
    const loaded = safe(() => readJson(path) as Manifest, path);
    if ("error" in loaded) manifestResults.push(loaded.error);
    else manifests[path] = loaded.value;
  }
  manifestResults.push(...checkManifests(manifests));
  groups.push(["manifests", manifestResults]);

  groups.push(["native catalog sources", checkNativeCatalogSources(manifests[".claude-plugin/marketplace.json"], manifests[".agents/plugins/marketplace.json"])]);
  groups.push(["plugin payload", checkPluginRoot()]);

  groups.push([
    "versions",
    checkVersions(ROOT).map((r) => ({ ok: r.ok, message: r.message })),
  ]);

  const evalResults: Result[] = [];
  const skillNames = listFiles(PLUGIN_SKILLS, (n) => n === "SKILL.md").map((path) =>
    path.slice(`${PLUGIN_SKILLS}/`.length, path.length - "/SKILL.md".length),
  );
  for (const path of listFiles("evals", (n) => n.endsWith(".json") && !n.endsWith(".schema.json"))) {
    // Generated reports are evidence, not a checked contract.
    if (path.startsWith("evals/results/") || path.startsWith("evals/mutation/")) continue;
    const schemaPath = path.replace(/\.json$/, ".schema.json");
    if (!existsSync(join(ROOT, schemaPath))) {
      evalResults.push({ ok: false, message: `${path} has no sibling ${schemaPath}` });
      continue;
    }
    const schema = safe(() => readJson(schemaPath), schemaPath);
    const data = safe(() => readJson(path), path);
    if ("error" in schema) evalResults.push(schema.error);
    else if ("error" in data) evalResults.push(data.error);
    else if (Array.isArray(schema.value) || Array.isArray(data.value)) {
      evalResults.push({ ok: false, message: `${path} or its schema is not a JSON object` });
    } else if ((data.value as { kind?: string }).kind === "scenarios") {
      // pstack is a separately installed host plugin, not part of this
      // repository. The repository gate must not read the host's plugin cache:
      // CI installs no pstack, and a gate that turned red there would fail
      // "one toolchain" for a host fact rather than a repository fact.
      // So the gate checks the declared names for a form the installed plugin
      // could match, and reports the host's state as a note rather than a
      // failure. The runner itself reads the installation and asserts against
      // it, so a host without pstack fails the pstack assertions at run time.
      const pstack = installedPstackSkills();
      if (pstack.length === 0) {
        evalResults.push({
          ok: true,
          message: `${path}: no pstack is installed on this host; its scenarios assert pstack consultation and cannot run here`,
        });
      }
      evalResults.push(...checkScenarios(schema.value as object, data.value, skillNames, pstack));
    } else evalResults.push(...checkEvals(schema.value as object, data.value));
  }
  groups.push(["evals", evalResults]);

  const skillFiles = listFiles(PLUGIN_SKILLS, (n) => n === "SKILL.md").map((path) => ({ path, text: read(path) }));
  groups.push(["skills", checkSkills(skillFiles, true)]);

  const linkFiles = listFiles(".", (n) => n.endsWith(".md"))
    .filter((p) => !isDependencyPath(p))
    // Template sources hold render expressions, not prose links; the compiler's
    // own tests verify rendered output instead.
    .filter((p) => !p.includes("/templates/"))
    .map((path) => ({ path, text: read(path) }));
  groups.push(["links", checkLinks(linkFiles)]);

  const heritageResults: Result[] = [];
  const heritageSchemaPath = `${PLUGIN_SKILLS}/rill-heritage/references/register.schema.json`;
  const heritageDataPath = `${PLUGIN_SKILLS}/rill-heritage/references/register.json`;
  const heritageSchema = safe(() => readJson(heritageSchemaPath), heritageSchemaPath);
  const heritageData = safe(() => readJson(heritageDataPath), heritageDataPath);
  if ("error" in heritageSchema) heritageResults.push(heritageSchema.error);
  else if ("error" in heritageData) heritageResults.push(heritageData.error);
  else {
    heritageResults.push(
      ...checkHeritage(
        heritageSchema.value as object,
        heritageData.value,
        integrationExists,
        (path) => {
          try {
            return read(path);
          } catch {
            return undefined;
          }
        },
      ),
    );
  }
  groups.push(["heritage", heritageResults]);

  let failed = 0;
  for (const [name, results] of groups) {
    for (const r of results) {
      if (!r.ok) failed += 1;
      console.log(`${r.ok ? "ok" : "FAIL"}  ${name}: ${r.message}`);
    }
  }
  if (failed > 0) {
    console.error(`\n${failed} check(s) failed`);
    process.exit(1);
  }
  console.log("\nall checks passed");
}

if (import.meta.main) main();
