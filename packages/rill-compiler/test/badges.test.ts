import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { check, compile, readInput, writeOutputs } from "../src/index";
import type { ProjectInput } from "../src/types";

const PACKAGE_ROOT = resolve(import.meta.dir, "..");

function staged(overrides: Partial<ProjectInput> = {}, version = "1.4.2-beta.1"): {
  root: string;
  input: ProjectInput;
} {
  const root = mkdtempSync(join(tmpdir(), "rill-badge-test-"));
  mkdirSync(join(root, ".git"), { recursive: true });
  mkdirSync(join(root, ".github"), { recursive: true });
  writeFileSync(join(root, ".git", "config"), '[remote "origin"]\n\turl = https://github.com/acme/widgets.git\n');
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "widgets", version }));
  writeFileSync(join(root, "LICENSE"), "MIT");
  mkdirSync(join(root, ".github", "workflows"), { recursive: true });
  writeFileSync(join(root, ".github", "workflows", "release.yml"), "name: release\n");
  writeFileSync(
    join(root, ".github", "repo-metadata.json"),
    JSON.stringify({ identity: { name: "Widgets", maturity: "experimental" }, readme_markers: [] }),
  );
  const input: ProjectInput = {
    schema_version: 2,
    identity: {
      name: "Widgets",
      tagline: "Build web widgets faster.",
      description: "A Web widget kit.",
      repository: "acme/widgets",
      badges: [{ kind: "version" }, { kind: "license" }],
      ...overrides.identity,
    },
    commands: { install: ["bun install"] },
    sections: {
      features: "Widgets is a kit.",
      "getting-started": "",
      usage: "Use widgets.",
      development: "",
      "project-structure": "",
      contributing: "",
      license: { spdx: "MIT", path: "LICENSE" },
      ...overrides.sections,
    },
    references: {
      "repo-metadata": ".github/repo-metadata.json",
      "package-manifest": "package.json",
      outputs: [{ path: "README.md", template: "readme" }],
    },
    ...overrides,
  };
  const config = join(root, "input.json");
  writeFileSync(config, JSON.stringify(input));
  const result = readInput(config, PACKAGE_ROOT);
  if (!result.valid) throw new Error(`test input rejected: ${JSON.stringify(result.diagnostics)}`);
  return { root, input: result.input };
}

function render(root: string, input: ProjectInput): string {
  const result = compile(input, { repoRoot: root });
  if (!result.ok) throw new Error(`compile failed: ${JSON.stringify(result.diagnostics)}`);
  return result.outputs[0].content;
}

export function shieldsBadgeLine(readme: string): string | undefined {
  for (const line of readme.split("\n")) {
    for (const tag of line.matchAll(/<img\b[^>]*>/gi)) {
      for (const attr of tag[0].matchAll(
        /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g,
      )) {
        if (attr[1].toLowerCase() !== "src") continue;
        const src = attr[2] ?? attr[3] ?? attr[4];
        if (!src) continue;
        try {
          if (new URL(src).hostname === "img.shields.io") return line;
        } catch {
          continue;
        }
      }
    }
  }
  return undefined;
}

function badgeRow(readme: string): string {
  const row = shieldsBadgeLine(readme);
  if (!row) throw new Error("no badge row rendered");
  return row;
}

describe("README badges", () => {
  test("finds a shields badge when src is not the first attribute and uses single quotes", () => {
    const line = `<img alt="x" src='https://img.shields.io/badge/x-blue' />`;
    expect(shieldsBadgeLine(`intro\n${line}\noutro`)).toBe(line);
  });

  test("rejects a foreign host whose URL path contains the badge host", () => {
    const line = `<img src="https://evil.example/img.shields.io/badge/x-blue" />`;
    expect(shieldsBadgeLine(`intro\n${line}\noutro`)).toBeUndefined();
  });

  test("derives version and license badges from canonical facts in canonical order", () => {
    const { root, input } = staged();
    const row = badgeRow(render(root, input));
    expect(row).toContain("https://img.shields.io/badge/version-1.4.2--beta.1-blue");
    expect(row.indexOf("version-1.4")).toBeLessThan(row.indexOf("license-MIT"));
    expect(row).toContain('href="https://github.com/acme/widgets/releases"');
    expect(row).toContain('href="LICENSE"');
    expect(row).toContain('alt="Version 1.4.2-beta.1 from the declared version source"');
    expect(row).toContain('alt="License MIT"');
  });

  test("renders a qualified workflow badge from the declared workflow file", () => {
    const { root, input } = staged({
      identity: {
        name: "Widgets",
        tagline: "Build web widgets faster.",
        description: "A Web widget kit.",
        repository: "acme/widgets",
        badges: [{ kind: "workflow", workflow: "release.yml" }],
      },
    });
    const row = badgeRow(render(root, input));
    expect(row).toContain(
      "https://img.shields.io/github/actions/workflow/status/acme/widgets/release.yml?label=release+workflow",
    );
    expect(row).toContain('href="https://github.com/acme/widgets/actions/workflows/release.yml"');
    expect(row).toContain("Release workflow status for acme/widgets");
  });

  test("keeps schema-v2 legacy workflow alt valid but renders a truthful replacement with a warning", () => {
    const legacyAlt = "Release workflow (manual dispatch available) status for acme/widgets";
    const { root, input } = staged({
      identity: {
        name: "Widgets",
        tagline: "Build web widgets faster.",
        description: "A Web widget kit.",
        repository: "acme/widgets",
        badges: [{ kind: "workflow", workflow: "release.yml", alt: legacyAlt }],
      },
    });
    expect(readInput(join(root, "input.json"), PACKAGE_ROOT).valid).toBe(true);
    const result = compile(input, { repoRoot: root });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const row = badgeRow(result.outputs[0].content);
    expect(row).toContain('alt="Release workflow status for acme/widgets"');
    expect(row).not.toContain("manual dispatch");
    const cli = spawnSync("bun", [
      join(PACKAGE_ROOT, "bin", "rill-compiler.ts"),
      "build", "--config", join(root, "input.json"), "--root", root,
    ], { cwd: PACKAGE_ROOT, encoding: "utf8" });
    expect(cli.status).toBe(0);
    expect(cli.stderr).toContain("WARN\tbadge-workflow-alt-outdated");
    expect(readFileSync(join(root, "README.md"), "utf8")).not.toContain("manual dispatch");
  });

  test("renders a GitHub Release badge for the canonical version without implying npm publication", () => {
    const { root, input } = staged({
      identity: {
        name: "Widgets",
        tagline: "Build web widgets faster.",
        description: "A Web widget kit.",
        repository: "acme/widgets",
        badges: [{ kind: "release" }],
      },
    });
    const row = badgeRow(render(root, input));
    expect(row).toContain("https://img.shields.io/github/v/release/acme/widgets?label=GitHub+release");
    expect(row).toContain('href="https://github.com/acme/widgets/releases/tag/v1.4.2-beta.1"');
    expect(row).toContain(
      "GitHub Release for declared version 1.4.2-beta.1; the image shows the latest release; not an npm publication claim",
    );
  });

  test("renders allowlisted platform badges from declared platform keys", () => {
    const { root, input } = staged({
      identity: {
        name: "Widgets",
        tagline: "Build web widgets faster.",
        description: "A Web widget kit.",
        repository: "acme/widgets",
        badges: [{ kind: "platform", platforms: ["claude-code", "omp", "codex-catalog"] }],
      },
    });
    const row = badgeRow(render(root, input));
    expect(row).toContain("badge/platform-Claude_Code_%7C_OMP_%7C_Codex_catalog-blue");
    expect(row).toContain('href="#getting-started"');
    expect(row).toContain("Declared platforms: Claude Code, OMP, Codex catalog");
    expect(row).not.toContain("Supported platforms:");
  });

  test("renders an operating-system badge from declared allowlisted values", () => {
    const { root, input } = staged({
      identity: {
        name: "Widgets",
        tagline: "Build web widgets faster.",
        description: "A Web widget kit.",
        repository: "acme/widgets",
        badges: [{ kind: "os", os: ["macos", "linux", "windows"] }],
      },
    });
    const row = badgeRow(render(root, input));
    expect(row).toContain("badge/OS-macOS_%7C_Linux_%7C_Windows-blue");
    expect(row).toContain('href="#getting-started"');
    expect(row).toContain("Operating systems: macOS, Linux, Windows");
  });

  test("omits the entire row when no badges are declared", () => {
    const { root, input } = staged();
    delete input.identity.badges;
    const readme = render(root, input);
    expect(readme).not.toContain("img.shields.io");
    expect(readme).not.toContain("<p></p>");
    expect(readme.startsWith("<!-- generated by rill-compiler")).toBe(true);

    input.identity.badges = [];
    expect(render(root, input)).not.toContain("img.shields.io");
  });

  test("escapes authored alt text and keeps label encoding deterministic", () => {
    const { root, input } = staged({
      identity: {
        name: "Widgets",
        tagline: "Build web widgets faster.",
        description: "A Web widget kit.",
        repository: "acme/widgets",
        badges: [{ kind: "version", label: "a b", alt: 'quote " and <tag>' }],
      },
    });
    const row = badgeRow(render(root, input));
    expect(row).toContain("badge/a_b-1.4.2--beta.1-blue");
    expect(row).toContain('alt="quote &quot; and &lt;tag&gt;"');
    expect(row).not.toContain('alt="quote " and <tag>"');

    const literalUnderscore = staged({
      identity: {
        name: "Widgets",
        tagline: "Build web widgets faster.",
        description: "A Web widget kit.",
        repository: "acme/widgets",
        badges: [{ kind: "version", label: "a_b" }],
      },
    });
    expect(badgeRow(render(literalUnderscore.root, literalUnderscore.input))).toContain(
      "badge/a__b-1.4.2--beta.1-blue",
    );
  });

  test("changed canonical values change only the relevant badge output", () => {
    const first = staged();
    const second = staged({}, "2.0.0");
    const firstRow = badgeRow(render(first.root, first.input));
    const secondRow = badgeRow(render(second.root, second.input));
    expect(firstRow).toContain("version-1.4.2--beta.1-blue");
    expect(secondRow).toContain("version-2.0.0-blue");
    expect(firstRow.replace(/version-[^)]*-blue/, "version-CHANGED-blue")).toBe(
      secondRow.replace(/version-[^)]*-blue/, "version-CHANGED-blue"),
    );

    const relicense = staged();
    relicense.input.sections.license.spdx = "Apache-2.0";
    expect(badgeRow(render(relicense.root, relicense.input))).toContain("license-Apache--2.0-blue");
  });

  test("badge tampering fails the normal drift check", () => {
    const { root, input } = staged();
    const output = compile(input, { repoRoot: root });
    if (!output.ok) throw new Error("compile failed");
    const generated = output.outputs[0].content;
    expect(writeOutputs(output.outputs, input, { repoRoot: root })).toEqual([]);
    expect(check(input, { repoRoot: root }).ok).toBe(true);

    writeFileSync(
      join(root, "README.md"),
      generated.replace("version-1.4.2--beta.1-blue", "version-9.9.9-blue"),
    );
    const drift = check(input, { repoRoot: root });
    expect(drift.ok).toBe(false);
    if (drift.ok) return;
    expect(drift.diagnostics[0].code).toBe("output-stale");
  });

  test("schema rejects an unknown kind, an arbitrary URL, an unsafe workflow filename, and unqualified workflow text, unknown platforms or operating systems, and arbitrary URLs", () => {
    const cases = [
      [{ kind: "downloads" }],
      [{ kind: "release", src: "https://evil.invalid" }],
      [{ kind: "version", src: "https://evil.invalid" }],
      [{ kind: "platform", platforms: ["unknown-host"] }],
      [{ kind: "platform" }],
      [{ kind: "os", os: ["plan9"] }],
      [{ kind: "os" }],
      [{ kind: "os", os: ["linux"], alt: "runs anywhere" }],
      [{ kind: "platform", platforms: ["claude-code"], alt: "Supported platforms: Claude Code" }],
      [{ kind: "platform", platforms: ["claude-code"], alt: "platforms: Claude Code" }],
      [{ kind: "release", alt: "Published to npm" }],
      [{ kind: "workflow" }],
      [{ kind: "workflow", workflow: "../../outside.yml" }],
      [{ kind: "workflow", workflow: "release.yml", alt: "Release workflow status" }],
      [
        {
          kind: "workflow",
          workflow: "release.yml",
          alt: "Release workflow (manual dispatch available) status is guaranteed green",
        },
      ],
    ];
    for (const badges of cases) {
      const root = mkdtempSync(join(tmpdir(), "rill-badge-invalid-"));
      const project = staged(undefined, "1.4.2").input;
      const input = { ...project, identity: { ...project.identity, badges } };
      const config = join(root, "input.json");
      writeFileSync(config, JSON.stringify(input));
      const result = readInput(config, PACKAGE_ROOT);
      expect(result.valid).toBe(false);
    }
  });

  test("refuses a license badge target that is not a repository-relative path", () => {
    const { root, input } = staged();
    input.sections.license.path = "javascript:alert(1)";
    const result = compile(input, { repoRoot: root });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.some((d) => d.code === "license-target-unsafe")).toBe(true);
  });

  test("rejects duplicate badge kinds during compilation", () => {
    const { root, input } = staged();
    input.identity.badges = [{ kind: "version" }, { kind: "version" }];
    expect(compile(input, { repoRoot: root })).toMatchObject({
      ok: false,
      diagnostics: [{ code: "badge-kind-duplicate" }],
    });
  });

  test("rejects missing license and workflow targets", () => {
    const { root, input } = staged({
      identity: {
        name: "Widgets",
        tagline: "Build web widgets faster.",
        description: "A Web widget kit.",
        repository: "acme/widgets",
        badges: [{ kind: "workflow", workflow: "missing.yml" }],
      },
    });
    input.sections.license.path = "COPYING";
    expect(compile(input, { repoRoot: root })).toMatchObject({
      ok: false,
      diagnostics: [
        { code: "readme-target-missing", path: "sections.license.path" },
        { code: "readme-target-missing", path: "identity.badges[0].workflow" },
      ],
    });
  });

  test("reports a workflow badge with no workflow file instead of throwing", () => {
    const { root, input } = staged();
    input.identity.badges = [{ kind: "workflow" } as never];
    expect(compile(input, { repoRoot: root })).toMatchObject({
      ok: false,
      diagnostics: [{ code: "badge-workflow-missing" }],
    });
  });

  test("identical validated inputs render byte-identical badge output", () => {
    const first = staged();
    const second = staged();
    expect(render(first.root, first.input)).toBe(render(second.root, second.input));
  });
});
