/**
 * rill-compiler public interface.
 *
 *   compile(input, { repoRoot })    → render every declared output
 *   check(input, { repoRoot })      → render and compare against files on disk
 *   writeOutputs(outputs, repoRoot) → safe write with path/ownership guards
 *
 * `readInput` + `validateInput` run first in the CLI path; invalid input never
 * reaches compilation.
 */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { compileDocsIndex, compileReadme, type DocsEntry } from "./compile";
import { collectFacts, readOrigin, readJson } from "./facts";
import type { Diagnostic, OutputFile, ProjectInput } from "./types";
import { loadSchema, readInput, validateInput } from "./validate";

export type CompileOptions = { repoRoot: string };

export type CompileSuccess = {
  ok: true;
  outputs: OutputFile[];
};

export type CompileFailure = {
  ok: false;
  diagnostics: Diagnostic[];
};

export type DocsSource = {
  /** The header line rendered above the table, e.g. "## Documents". */
  header: string;
  documents: DocsEntry[];
};

/**
 * Docs-index sources come from the input document's declared output targets
 * and a consumer-supplied document list; a `docs-index` output without a
 * source is a diagnostic, not an empty file.
 */
const docsSources = new Map<string, DocsSource>();

/** Register the document list for a `docs-index` output path. */
export function registerDocsIndex(path: string, source: DocsSource): void {
  docsSources.set(path, source);
}

export function resetDocsIndexRegistry(): void {
  docsSources.clear();
}

/** Render every declared output. No writes happen here. */
export function compile(input: ProjectInput, options: CompileOptions): CompileSuccess | CompileFailure {
  const diagnostics: Diagnostic[] = [];
  const factResult = collectFacts(input, options.repoRoot);
  if (!factResult.facts) return { ok: false, diagnostics: factResult.diagnostics };
  const facts = factResult.facts;

  if (input.identity.repository.startsWith("http")) {
    diagnostics.push({
      code: "identity-repository-shape",
      severity: "error",
      path: "identity.repository",
      message: "identity.repository must be owner/repo, not a URL",
    });
  }

  const outputs: OutputFile[] = [];
  for (const target of input.references.outputs) {
    if (target.template === "readme") {
      outputs.push({ path: target.path, template: target.template, content: compileReadme(input, facts) });
    } else if (target.template === "docs-index") {
      const source = docsSources.get(target.path);
      if (!source) {
        diagnostics.push({
          code: "docs-index-unregistered",
          severity: "error",
          path: target.path,
          message:
            "a docs-index output needs registerDocsIndex(path, { header, documents }) before compile; the compiler does not invent document lists",
        });
        continue;
      }
      outputs.push({ path: target.path, template: target.template, content: compileDocsIndex(source.header, source.documents) });
    }
  }
  if (diagnostics.length > 0) return { ok: false, diagnostics };
  if (outputs.length === 0) {
    return {
      ok: false,
      diagnostics: [
        { code: "no-outputs", severity: "error", message: "references.outputs declares no supported outputs" },
      ],
    };
  }
  return { ok: true, outputs };
}

/** Render and compare against files on disk. Differences name file and line. */
export function check(input: ProjectInput, options: CompileOptions): CompileSuccess | CompileFailure {
  const result = compile(input, options);
  if (!result.ok) return result;
  const diagnostics: Diagnostic[] = [];
  for (const output of result.outputs) {
    const actualPath = join(options.repoRoot, output.path);
    if (!existsSync(actualPath)) {
      diagnostics.push({
        code: "output-missing",
        severity: "error",
        path: output.path,
        message: "declared output does not exist; run the build",
      });
      continue;
    }
    const actual = readFileSync(actualPath, "utf8");
    if (actual !== output.content) {
      let line = 1;
      const max = Math.min(actual.length, output.content.length);
      for (let i = 0; i < max && actual[i] === output.content[i]; i += 1) {
        if (actual[i] === "\n") line += 1;
      }
      diagnostics.push({
        code: "output-stale",
        severity: "error",
        path: output.path,
        message: `differs from generated output at line ${line}; rebuild from the input document`,
      });
    }
  }
  if (diagnostics.length > 0) return { ok: false, diagnostics };
  return result;
}

/**
 * Write outputs with the safety guards: every path must be a declared output,
 * inside the repo root, with no `..` segment. All validation precedes the
 * first write; a failing guard aborts before anything is modified.
 */
export function writeOutputs(outputs: OutputFile[], input: ProjectInput, options: CompileOptions): Diagnostic[] {
  const declared = new Set(input.references.outputs.map((target) => target.path));
  const diagnostics: Diagnostic[] = [];
  const repoRoot = resolve(options.repoRoot);
  const prepared: Array<{ path: string; content: string }> = [];

  for (const output of outputs) {
    if (!declared.has(output.path)) {
      diagnostics.push({
        code: "write-undeclared",
        severity: "error",
        path: output.path,
        message: "path is not declared in references.outputs; refusing to write",
      });
      continue;
    }
    const abs = resolve(join(repoRoot, output.path));
    if (!abs.startsWith(`${repoRoot}/`)) {
      diagnostics.push({
        code: "write-escapes-root",
        severity: "error",
        path: output.path,
        message: "path resolves outside the repository root; refusing to write",
      });
      continue;
    }
    prepared.push({ path: abs, content: output.content });
  }
  if (diagnostics.length > 0) return diagnostics;

  for (const file of prepared) {
    mkdirSync(dirname(file.path), { recursive: true });
    writeFileSync(file.path, file.content);
  }
  return [];
}

/**
 * Verify the input document's declared repository matches this checkout's
 * origin. Remote-facing operations (metadata sync) must call this; a mismatch
 * is the wrong-repo write the portal audit called out.
 */
export function verifyRepositoryMatch(input: ProjectInput, options: CompileOptions): Diagnostic[] {
  const origin = readOrigin(options.repoRoot);
  if (!origin) {
    return [
      {
        code: "origin-unreadable",
        severity: "error",
        message: "cannot read .git/config origin; refusing remote-facing work",
      },
    ];
  }
  if (origin !== input.identity.repository) {
    return [
      {
        code: "wrong-repository",
        severity: "error",
        message: `input declares ${input.identity.repository} but the checkout origin is ${origin}; refusing remote-facing work`,
      },
    ];
  }
  return [];
}

export { collectFacts, readOrigin, readJson, loadSchema, readInput, validateInput };
export type { Diagnostic, OutputFile, ProjectInput };
export type { Facts } from "./facts";
