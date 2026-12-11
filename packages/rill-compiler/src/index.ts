import { chmodSync, existsSync, lstatSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { compileReadme } from "./compile";
import { collectFacts, readJson, readOrigin } from "./facts";
import type { Diagnostic, OutputFile, ProjectInput } from "./types";
import { loadSchema, readInput, validateInput } from "./validate";

export type CompileOptions = { repoRoot: string };
export type CompileSuccess = { ok: true; outputs: [OutputFile]; diagnostics?: Diagnostic[] };
export type CompileFailure = { ok: false; diagnostics: Diagnostic[] };

function hasErrors(diagnostics: Diagnostic[]): boolean {
  return diagnostics.some(({ severity }) => severity === "error");
}

function declaresReadme(outputs: ProjectInput["references"]["outputs"]): boolean {
  return Array.isArray(outputs) && outputs.length === 1 && outputs[0]?.path === "README.md" && outputs[0]?.template === "readme";
}

/**
 * The repository root bounds package-relative references that reach above the build root.
 *
 * The build root is never its own boundary candidate: a package directory holds a
 * `package.json` of its own, so only an ancestor can be the enclosing repository.
 * A checkout has `.git`; an exported tree such as `git archive` or a tarball has
 * the root lockfile or `plugin.json` instead. Neither marker is a directory a
 * consumer's parent tree is likely to carry by accident, unlike `.github`.
 */
const REPOSITORY_MARKERS = [".git", "bun.lock", "bun.lockb", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "plugin.json", "package.json"];

function repositoryBoundary(repoRoot: string): string {
  const root = resolve(repoRoot);
  // A nested Git checkout/worktree owns its own target boundary even when its
  // parent is another repository or exported tree.
  if (existsSync(join(root, ".git"))) return root;
  let dir = dirname(root);
  for (;;) {
    if (REPOSITORY_MARKERS.some((marker) => existsSync(join(dir, marker)))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return root;
    dir = parent;
  }
}

function validateLocalTarget(absolute: string, boundary: string, key: string, diagnostics: Diagnostic[]): void {
  const root = resolve(boundary);
  if (!absolute.startsWith(`${root}${sep}`) || !existsSync(absolute)) {
    diagnostics.push({ code: "readme-target-missing", severity: "error", path: key, message: "the referenced file must exist inside the repository" });
    return;
  }
  try {
    if (!statSync(absolute).isFile() || !realpathSync(absolute).startsWith(`${realpathSync(root)}${sep}`)) {
      diagnostics.push({ code: "readme-target-unsafe", severity: "error", path: key, message: "the referenced file must be a regular file inside the repository" });
    }
  } catch {
    diagnostics.push({ code: "readme-target-missing", severity: "error", path: key, message: "the referenced file cannot be resolved" });
  }
}

export function compile(input: ProjectInput, options: CompileOptions): CompileSuccess | CompileFailure {
  const diagnostics: Diagnostic[] = [];
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(input.identity.repository)) {
    diagnostics.push({ code: "identity-repository-shape", severity: "error", path: "identity.repository", message: "identity.repository must be owner/repo, not a URL" });
  }
  if (!declaresReadme(input.references.outputs)) {
    diagnostics.push({ code: "output-declaration-invalid", severity: "error", path: "references.outputs", message: "exactly one root README.md output must be declared" });
  }
  if (diagnostics.length) return { ok: false, diagnostics };
  const facts = collectFacts(input, options.repoRoot);
  if (!facts.facts) return { ok: false, diagnostics: facts.diagnostics };
  const boundary = repositoryBoundary(options.repoRoot);
  const licensePath = input.sections.license.path;
  // A non-relative target is a shape error that compileReadme already reports;
  // existence is only meaningful for a repository-relative path.
  if (!isAbsolute(licensePath) && !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(licensePath)) {
    validateLocalTarget(resolve(options.repoRoot, licensePath), boundary, "sections.license.path", diagnostics);
  }
  const badgeKinds = new Set<string>();
  for (const [index, badge] of (input.identity.badges ?? []).entries()) {
    if (badgeKinds.has(badge.kind)) {
      diagnostics.push({ code: "badge-kind-duplicate", severity: "error", path: `identity.badges[${index}].kind`, message: `badge kind ${badge.kind} may appear only once` });
    }
    badgeKinds.add(badge.kind);
    if (badge.kind === "workflow" && typeof badge.workflow === "string" && badge.workflow.length > 0) {
      validateLocalTarget(join(boundary, ".github", "workflows", badge.workflow), boundary, `identity.badges[${index}].workflow`, diagnostics);
    }
  }
  const content = compileReadme(input, facts.facts, diagnostics);
  if (hasErrors(diagnostics)) return { ok: false, diagnostics };
  return { ok: true, outputs: [{ ...input.references.outputs[0], content }], diagnostics };
}

export function check(input: ProjectInput, options: CompileOptions): CompileSuccess | CompileFailure {
  const result = compile(input, options);
  if (!result.ok) return result;
  const path = join(options.repoRoot, "README.md");
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) {
    return { ok: false, diagnostics: [{ code: "output-missing", severity: "error", path: "README.md", message: "root README.md is required; run the build" }] };
  }
  if (!stat.isFile()) {
    return { ok: false, diagnostics: [{ code: "output-unsafe", severity: "error", path: "README.md", message: "root README.md must be a regular file" }] };
  }
  const actual = readFileSync(path, "utf8");
  const expected = result.outputs[0].content;
  if (actual === expected) return result;
  let line = 1;
  const length = Math.min(actual.length, expected.length);
  for (let i = 0; i < length && actual[i] === expected[i]; i += 1) {
    if (actual[i] === "\n") line += 1;
  }
  return { ok: false, diagnostics: [{ code: "output-stale", severity: "error", path: "README.md", message: `differs from generated output at line ${line}; rebuild from the input document` }] };
}

export function writeOutputs(outputs: OutputFile[], input: ProjectInput, options: CompileOptions): Diagnostic[] {
  const [output] = outputs;
  if (!declaresReadme(input.references.outputs) || outputs.length !== 1 || output?.path !== "README.md" || output.template !== "readme") {
    return [{ code: "write-undeclared", severity: "error", path: output?.path, message: "only the declared root README.md output can be written" }];
  }
  const path = join(options.repoRoot, output.path);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) {
    return [{ code: "output-unsafe", severity: "error", path: output.path, message: "root README.md must be a regular file" }];
  }
  const temporary = mkdtempSync(join(options.repoRoot, ".rill-readme-"));
  try {
    const next = join(temporary, output.path);
    writeFileSync(next, output.content);
    if (stat) chmodSync(next, stat.mode & 0o777);
    renameSync(next, path);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
  return [];
}

export function verifyRepositoryMatch(input: ProjectInput, options: CompileOptions): Diagnostic[] {
  const origin = readOrigin(options.repoRoot);
  if (!origin) return [{ code: "origin-unreadable", severity: "error", message: "cannot read .git/config origin; refusing remote-facing work" }];
  if (origin !== input.identity.repository) return [{ code: "wrong-repository", severity: "error", message: `input declares ${input.identity.repository} but the checkout origin is ${origin}; refusing remote-facing work` }];
  return [];
}

export { collectFacts, readJson, readOrigin, loadSchema, readInput, validateInput };
export type { Diagnostic, OutputFile, ProjectInput };
export type { Facts } from "./facts";
