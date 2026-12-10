import { chmodSync, lstatSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compileReadme } from "./compile";
import { collectFacts, readJson, readOrigin } from "./facts";
import type { Diagnostic, OutputFile, ProjectInput } from "./types";
import { loadSchema, readInput, validateInput } from "./validate";

export type CompileOptions = { repoRoot: string };
export type CompileSuccess = { ok: true; outputs: [OutputFile] };
export type CompileFailure = { ok: false; diagnostics: Diagnostic[] };

export function compile(input: ProjectInput, options: CompileOptions): CompileSuccess | CompileFailure {
  const facts = collectFacts(input, options.repoRoot);
  if (!facts.facts) return { ok: false, diagnostics: facts.diagnostics };
  const diagnostics: Diagnostic[] = [];
  const content = compileReadme(input, facts.facts, diagnostics);
  if (diagnostics.length) return { ok: false, diagnostics };
  return { ok: true, outputs: [{ ...input.references.outputs[0], content }] };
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
  const target = input.references.outputs[0];
  const [output] = outputs;
  if (outputs.length !== 1 || output.path !== "README.md" || output.path !== target?.path || output.template !== target.template) {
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
