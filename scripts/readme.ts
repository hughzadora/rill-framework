#!/usr/bin/env bun
/**
 * README drift check.
 *
 * Thin repository entry point over the reusable compiler package: it runs the
 * same CLI a consumer installs, against this repository's committed input
 * document, and reports the package's structured diagnostics in this
 * repository's check format. No rendering logic lives here.
 *
 *   bun scripts/readme.ts --check   # compare the README with the render
 *   bun run readme:build            # rebuild the README from the input
 */
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const CLI = join(ROOT, "packages", "rill-compiler", "bin", "rill-compiler.ts");
const CONFIG = join(ROOT, "rill-compiler.json");

const command = process.argv[2];
if (command !== "--check") {
  console.error("usage: bun scripts/readme.ts --check");
  process.exit(2);
}

const run = spawnSync("bun", [CLI, "check", "--config", CONFIG, "--root", ROOT], {
  cwd: ROOT,
  encoding: "utf8",
});

if (run.status === 0) {
  console.log("ok  readme: README.md matches the render from rill-compiler.json");
  process.exit(0);
}

// The CLI prints structured `FAIL <tab> code <tab> path <tab> message` lines;
// surface the first diagnostic in this repository's check format.
const first = (run.stderr ?? "")
  .split("\n")
  .map((line) => line.split("\t"))
  .find((fields) => fields[0] === "FAIL");

console.error(`FAIL  readme: ${first ? `${first[1]}: ${first[2]}` : run.stderr?.trim() || `rill-compiler exited ${run.status}`}`);
console.error("\nreadme drift check failed");
process.exit(1);