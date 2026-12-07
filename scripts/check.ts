import { readdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, extname } from "node:path";
import Ajv2020 from "ajv/dist/2020";

const ROOT = resolve(import.meta.dir, "..");

type Result = { ok: boolean; message: string };

const read = (p: string) => readFileSync(join(ROOT, p), "utf8");
const readJson = (p: string) => JSON.parse(read(p)) as unknown;

function listFiles(dir: string, ext: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const rel = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(rel, ext));
    else if (entry.name.endsWith(ext)) out.push(rel);
  }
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

// --- manifest consistency ------------------------------------------------

export const CANONICAL_MANIFEST = "plugin.json";
const MIRROR_MANIFESTS = [
  ".claude-plugin/plugin.json",
  ".claude-plugin/marketplace.json",
  ".agents/plugins/marketplace.json",
];

type Manifest = Record<string, unknown>;

export function checkManifests(
  manifests: Record<string, Manifest>,
  canonicalPath = CANONICAL_MANIFEST,
): Result[] {
  const results: Result[] = [];
  const canonical = manifests[canonicalPath];
  if (!canonical) {
    return [{ ok: false, message: `canonical manifest ${canonicalPath} is missing` }];
  }
  const { name, version, description } = canonical as {
    name?: string;
    version?: string;
    description?: string;
  };
  if (!name) results.push({ ok: false, message: `${canonicalPath} has no name` });

  for (const path of Object.keys(manifests)) {
    if (path === canonicalPath) continue;
    const m = manifests[path];
    const isMarketplace = Array.isArray(m.plugins);
    if (!isMarketplace) {
      const fields: Array<[string, unknown, unknown]> = [
        ["name", m.name, name],
        ["description", m.description, description],
        ["version", m.version, version],
      ];
      for (const [field, actual, expected] of fields) {
        if (actual === undefined) continue; // a mirror may legitimately omit a field
        if (actual !== expected) {
          results.push({
            ok: false,
            message: `${path} ${field} "${String(actual)}" differs from ${canonicalPath} "${String(expected)}"`,
          });
        }
      }
    }
    // A marketplace entry repeats the bundle name and description; the
    // marketplace's own top-level description describes the catalog, not the plugin.
    if (isMarketplace) {
      for (const plugin of m.plugins as Array<Record<string, unknown>>) {
        if (plugin.description !== undefined && plugin.description !== description) {
          results.push({
            ok: false,
            message: `${path} plugin description "${String(plugin.description)}" differs from ${canonicalPath} "${String(description)}"`,
          });
        }
        if (plugin.name !== undefined && plugin.name !== name) {
          results.push({
            ok: false,
            message: `${path} plugin name "${String(plugin.name)}" differs from ${canonicalPath} "${String(name)}"`,
          });
        }
      }
    }
  }
  if (results.length === 0) {
    results.push({ ok: true, message: `manifests agree with ${canonicalPath}` });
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

// --- skills --------------------------------------------------------------

export function checkSkills(files: Array<{ path: string; text: string }>): Result[] {
  const results: Result[] = [];
  const seen = new Map<string, string>();
  for (const { path, text } of files) {
    const match = /^---\n([\s\S]*?)\n---/.exec(text);
    if (!match) {
      results.push({ ok: false, message: `${path} has no YAML frontmatter` });
      continue;
    }
    const name = /^name:\s*(\S+)\s*$/m.exec(match[1])?.[1];
    const description = /^description:\s*(.+)$/m.exec(match[1])?.[1];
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

// --- links ---------------------------------------------------------------

function slug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[^a-z0-9 -]/g, "")
    .replace(/ /g, "-");
}

function headings(text: string): Set<string> {
  const out = new Set<string>();
  let fenced = false;
  for (const line of text.split("\n")) {
    if (line.startsWith("```")) fenced = !fenced;
    if (fenced) continue;
    const m = /^#{1,6}\s+(.+)$/.exec(line);
    if (m) out.add(slug(m[1]));
  }
  return out;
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
    let fenced = false;
    for (const line of text.split("\n")) {
      if (line.startsWith("```")) fenced = !fenced;
      if (fenced) continue;
      for (const m of line.matchAll(/(!?)\[[^\]]*\]\(([^)\s]+)\)/g)) {
        if (m[1] === "!") continue;
        const target = m[2];
        if (/^(https?:|mailto:)/.test(target)) continue;
        const [filePart, anchor] = target.split("#");
        const targetAbs = filePart ? resolve(dirname(abs), filePart) : abs;
        const isDir = existsSync(targetAbs) && statSync(targetAbs).isDirectory();
        if (isDir && !anchor) continue; // a directory link is a valid tree pointer
        if (!existsSync(targetAbs) || !statSync(targetAbs).isFile()) {
          results.push({ ok: false, message: `${path} -> missing ${target}` });
          continue;
        }
        if (anchor && extname(targetAbs) === ".md") {
          if (!heads(targetAbs).has(anchor)) {
            results.push({ ok: false, message: `${path} -> missing anchor #${anchor} in ${relative(ROOT, targetAbs)}` });
          }
        }
      }
    }
  }
  if (results.length === 0) {
    results.push({ ok: true, message: `${files.length} files: relative links and anchors resolve` });
  }
  return results;
}

// --- source-of-truth map -------------------------------------------------

function globExists(pattern: string): boolean {
  const segments = pattern.split("/");
  const walk = (dir: string, i: number): boolean => {
    if (i === segments.length) return existsSync(dir);
    const seg = segments[i];
    const entries = readdirSync(dir, { withFileTypes: true });
    if (seg === "*") {
      return entries.some(
        (e) =>
          (i === segments.length - 1 ? e.isFile() : e.isDirectory()) &&
          walk(join(dir, e.name), i + 1),
      );
    }
    const isLast = i === segments.length - 1;
    return entries.some((e) => {
      if (!e.name.startsWith(seg.split("*")[0])) return false;
      if (isLast && !e.isFile()) return false;
      return walk(join(dir, e.name), i + 1);
    });
  };
  return walk(ROOT, 0);
}

export function checkSourceMap(
  readme: string,
  section: string,
  exists: (path: string) => boolean,
): Result[] {
  const results: Result[] = [];
  const start = readme.indexOf(`## ${section}`);
  if (start === -1) {
    return [{ ok: false, message: `README has no "## ${section}" section` }];
  }
  const rest = readme.slice(start + `## ${section}`.length);
  const end = rest.search(/^## /m);
  const body = end === -1 ? rest : rest.slice(0, end);
  const paths = [...body.matchAll(/`([^`]+)`/g)]
    .map((m) => m[1])
    .filter((p) => p.includes("/") || /\.(json|md|ts)$/.test(p));
  if (paths.length === 0) {
    results.push({ ok: false, message: `"## ${section}" names no canonical paths` });
  }
  for (const p of paths) {
    if (/[*?]/.test(p)) {
      if (!globExists(p)) {
        results.push({ ok: false, message: `source-of-truth map glob ${p} matches no file` });
      }
    } else if (!exists(p)) {
      results.push({ ok: false, message: `source-of-truth map names missing path ${p}` });
    }
  }
  if (results.length === 0) {
    results.push({ ok: true, message: `source-of-truth map: ${paths.length} paths exist` });
  }
  return results;
}

// --- main ----------------------------------------------------------------

function main(): void {
  const groups: Array<[string, Result[]]> = [];

  const manifests: Record<string, Manifest> = {};
  for (const path of [CANONICAL_MANIFEST, ...MIRROR_MANIFESTS]) {
    manifests[path] = readJson(path) as Manifest;
  }
  groups.push(["manifests", checkManifests(manifests)]);

  groups.push([
    "evals",
    checkEvals(readJson("evals/workflow-routing.schema.json"), readJson("evals/workflow-routing.json")),
  ]);

  const skillFiles = listFiles("skills", "SKILL.md").map((path) => ({ path, text: read(path) }));
  groups.push(["skills", checkSkills(skillFiles)]);

  const linkFiles = [
    "README.md",
    ...listFiles("skills", ".md"),
    ...listFiles("evals", ".md"),
  ].map((path) => ({ path, text: read(path) }));
  groups.push(["links", checkLinks(linkFiles)]);

  groups.push([
    "source map",
    checkSourceMap(read("README.md"), "Canonical sources", (p) => existsSync(join(ROOT, p))),
  ]);

  let failed = 0;
  for (const [name, results] of groups) {
    for (const r of results) {
      const mark = r.ok ? "ok" : "FAIL";
      if (!r.ok) failed += 1;
      console.log(`${mark}  ${name}: ${r.message}`);
    }
  }
  if (failed > 0) {
    console.error(`\n${failed} check(s) failed`);
    process.exit(1);
  }
  console.log("\nall checks passed");
}

if (import.meta.main) main();
