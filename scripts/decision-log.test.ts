import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script = join(import.meta.dir, "../skills/show-me-your-work/scripts/log.sh");

test("decision log appends single-line rows and keeps formula-like cells inert", () => {
  const root = mkdtempSync(join(tmpdir(), "rill-decision-log-"));
  try {
    const path = join(root, "work", "decisions.tsv");
    execFileSync("bash", [script, path, "=1", "+2", "-3", "@ref", "one\ttwo\nthree\rfour"]);
    execFileSync("bash", [script, path, "next", "decision", "why", "evidence", "result"]);

    const [header, first, second, ...remaining] = readFileSync(path, "utf8").trimEnd().split("\n");
    expect(header).toBe("ts\tphase\tdecision\twhy\tevidence\tresult");
    expect(first?.split("\t").slice(1)).toEqual(["'=1", "'+2", "'-3", "'@ref", "one two three four"]);
    expect(second?.split("\t").slice(1)).toEqual(["next", "decision", "why", "evidence", "result"]);
    expect(remaining).toEqual([]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
