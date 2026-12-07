#!/usr/bin/env bun
/**
 * rill-compiler CLI.
 *
 *   rill-compiler build --config <input.json> [--root <dir>]   render and write declared outputs
 *   rill-compiler check --config <input.json> [--root <dir>]   render and compare; nonzero on drift
 *
 * Exit codes: 0 ok, 1 diagnostics, 2 usage error. Diagnostics are structured
 * lines: code<TAB>path<TAB>message.
 */
import { resolve } from "node:path";
import {
  check,
  compile,
  readInput,
  verifyRepositoryMatch,
  writeOutputs,
  type Diagnostic,
} from "../src/index";

function printDiagnostics(diagnostics: Diagnostic[]): void {
  for (const d of diagnostics) {
    console.error(`FAIL\t${d.code}\t${d.path ?? "-"}\t${d.message}`);
  }
}

function usage(): number {
  console.error("usage: rill-compiler <build|check> --config <input.json> [--root <dir>]");
  return 2;
}

function main(): number {
  const [command, ...rest] = process.argv.slice(2);
  if (command !== "build" && command !== "check") return usage();
  const configIndex = rest.indexOf("--config");
  if (configIndex === -1 || !rest[configIndex + 1]) return usage();
  const configPath = rest[configIndex + 1];
  const rootIndex = rest.indexOf("--root");
  const repoRoot = rootIndex !== -1 && rest[rootIndex + 1] ? resolve(rest[rootIndex + 1]) : process.cwd();

  const packageRoot = resolve(import.meta.dir, "..");
  const validated = readInput(configPath, packageRoot);
  if (!validated.valid) {
    printDiagnostics(validated.diagnostics);
    return 1;
  }
  const input = validated.input;

  const options = { repoRoot };
  if (command === "build") {
    const repoMatch = verifyRepositoryMatch(input, options);
    if (repoMatch.length > 0) {
      printDiagnostics(repoMatch);
      return 1;
    }
  }

  const result = command === "build" ? compile(input, options) : check(input, options);
  if (!result.ok) {
    printDiagnostics(result.diagnostics);
    return 1;
  }
  if (command === "build") {
    const writeDiagnostics = writeOutputs(result.outputs, input, options);
    if (writeDiagnostics.length > 0) {
      printDiagnostics(writeDiagnostics);
      return 1;
    }
    for (const output of result.outputs) console.log(`ok\twritten\t${output.path}`);
  } else {
    for (const output of result.outputs) console.log(`ok\tcurrent\t${output.path}`);
  }
  return 0;
}

process.exit(main());
