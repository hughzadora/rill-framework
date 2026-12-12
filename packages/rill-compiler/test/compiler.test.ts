import { afterEach, expect, test } from "bun:test";
import { readInput } from "../src/validate";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { check, compile, loadSchema, validateInput, verifyRepositoryMatch, writeOutputs } from "../src/index";
import type { OutputFile, ProjectInput } from "../src/types";

const PACKAGE_ROOT = resolve(import.meta.dir, "..");
const TITLES = ["Overview", "Features", "Getting Started", "Usage", "Development", "Project Structure", "Contributing", "License"];

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function repo(): string {
  const root = mkdtempSync(join(tmpdir(), "rill-compiler-"));
  roots.push(root);
  mkdirSync(join(root, ".git"));
  writeFileSync(join(root, ".git/config"), '[remote "origin"]\n\turl = https://github.com/acme/widgets.git\n');
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "widgets", version: "1.4.2" }));
  writeFileSync(join(root, "LICENSE"), "MIT");
  mkdirSync(join(root, ".github/workflows"), { recursive: true });
  writeFileSync(join(root, ".github/workflows/release.yml"), "name: release\n");
  const metadata = { identity: { name: "Widgets", maturity: "experimental" }, readme_markers: [] };
  writeFileSync(join(root, ".github/repo-metadata.json"), JSON.stringify(metadata));
  return root;
}

function input(): ProjectInput {
  return {
    schema_version: 2,
    identity: {
      name: "Widgets",
      tagline: "Useful widgets",
      description: "A widget library.",
      repository: "acme/widgets",
      badges: [
        { kind: "os", os: ["linux"] },
        { kind: "release" },
        { kind: "platform", platforms: ["claude-code"] },
        { kind: "workflow", workflow: "release.yml" },
        { kind: "license" },
        { kind: "version" },
      ],
    },
    commands: {
      install: ["bun install"],
      run: ["bun run start"],
      check: ["bun run check"],
      test: ["bun test"],
      build: ["bun run build"],
    },
    sections: {
      features: "Composable widgets.",
      "getting-started": "Install dependencies.",
      usage: "Import a widget.",
      development: "Run development commands.",
      "project-structure": "Source is in src/.",
      contributing: "Open a pull request.",
      license: { spdx: "MIT", path: "LICENSE" },
    },
    references: {
      "repo-metadata": ".github/repo-metadata.json",
      "package-manifest": "package.json",
      outputs: [{ path: "README.md", template: "readme" }],
    },
  };
}

function render(project: ProjectInput, root: string): string {
  const result = compile(project, { repoRoot: root });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.outputs[0].content;
}

test("schema v2 renders exactly the fixed eight headings in order", () => {
  const readme = render(input(), repo());
  expect([...readme.matchAll(/^## (.+)$/gm)].map((match) => match[1])).toEqual(TITLES);
});

test("all six badges render in canonical order regardless of declaration order", () => {
  const readme = render(input(), repo());
  const kinds = [...readme.matchAll(/<img src="https:\/\/img.shields.io\/([^"?]+)(?:\?[^"]*)?"/g)]
    .map((match) => match[1]);
  expect(kinds).toEqual([
    "badge/version-1.4.2-blue",
    "badge/license-MIT-blue",
    "github/actions/workflow/status/acme/widgets/release.yml",
    "github/v/release/acme/widgets",
    "badge/platform-Claude_Code-blue",
    "badge/OS-Linux-blue",
  ]);
});

test("install, run, check, test, and build commands all render", () => {
  const project = input();
  const readme = render(project, repo());
  for (const command of Object.values(project.commands).flat()) {
    expect(readme).toContain(`\n${command}\n`);
  }
});

test("does not duplicate install commands already grouped in Getting Started", () => {
  const project = input();
  project.commands.install = ["claude plugin install rill-framework@rill-framework"];
  project.sections["getting-started"] = `### Claude Code\n\n\`\`\`sh\n${project.commands.install[0]}\n\`\`\``;
  const readme = render(project, repo());
  expect(readme.match(/claude plugin install rill-framework@rill-framework/g)).toHaveLength(1);
});

test("does not suppress install commands mentioned only in an HTML comment", () => {
  const project = input();
  project.commands.install = ["claude plugin install rill-framework@rill-framework"];
  project.sections["getting-started"] = `<!-- ${project.commands.install[0]} -->`;
  const readme = render(project, repo());
  expect(readme.match(/claude plugin install rill-framework@rill-framework/g)).toHaveLength(2);
  expect(readme).toContain(`\n${project.commands.install[0]}\n`);
});

test.each([
  `<!-- \`\`\`sh\nclaude plugin install rill-framework@rill-framework\n\`\`\` -->`,
  `\`\`\`\`text\n\`\`\`sh\nclaude plugin install rill-framework@rill-framework\n\`\`\`\n\`\`\`\``,
])("does not suppress install commands in comments or nested fences", (prose) => {
  const project = input();
  project.commands.install = ["claude plugin install rill-framework@rill-framework"];
  project.sections["getting-started"] = prose;
  const readme = render(project, repo());
  expect(readme.match(/claude plugin install rill-framework@rill-framework/g)).toHaveLength(2);
  expect(readme).toContain(`\n\`\`\`sh\n${project.commands.install[0]}\n\`\`\``);
});

test("schema v2 rejects v1, configurable headings and non-root or duplicate outputs", () => {
  const project = input();
  const schema = loadSchema(PACKAGE_ROOT);
  for (const invalid of [
    { ...project, commands: undefined },
    { ...project, commands: { ...project.commands, install: [] } },
    { ...project, identity: { ...project.identity, repository: "https://github.com/acme/widgets" } },
    { ...project, schema_version: 1 },
    { ...project, sections: { ...project.sections, order: TITLES } },
    { ...project, sections: { ...project.sections, extra: [] } },
    { ...project, references: { ...project.references, outputs: [] } },
    { ...project, references: { ...project.references, outputs: [{ path: "docs/README.md", template: "readme" }] } },
    { ...project, references: { ...project.references, outputs: [...project.references.outputs, ...project.references.outputs] } },
  ]) {
    expect(validateInput(schema, invalid).valid).toBe(false);
  }
});

test("readInput fails closed when the config file is missing", () => {
  expect(readInput(join(repo(), "missing.json"), PACKAGE_ROOT)).toMatchObject({ valid: false, diagnostics: [{ code: "input-unreadable" }] });
});

test("direct compilation rejects unsafe identity and output declarations", () => {
  const root = repo();
  const invalidIdentity = input();
  invalidIdentity.identity.repository = "https://example.com/acme/widgets";
  expect(compile(invalidIdentity, { repoRoot: root })).toMatchObject({ ok: false, diagnostics: [{ code: "identity-repository-shape" }] });
  const invalidOutputs = input();
  invalidOutputs.references.outputs = [] as unknown as ProjectInput["references"]["outputs"];
  expect(compile(invalidOutputs, { repoRoot: root })).toMatchObject({ ok: false, diagnostics: [{ code: "output-declaration-invalid" }] });
});

test.each(["## Extra", "   ## Extra", "Extra\n-----", "<h2>Extra</h2>", "<H2>Extra</H2>", "<h2>Unclosed", "```text\nUnclosed"])(
  "rejects prose that changes the rendered heading structure: %s",
  (features) => {
    const project = input();
    project.sections.features = features;
    expect(compile(project, { repoRoot: repo() })).toMatchObject({
      ok: false,
      diagnostics: [{ code: "readme-heading-structure" }],
    });
  },
);

test("ignores literal headings in comments, attributes, and code without changing the Markdown", () => {
  const project = input();
  const features = '<!-- <h2>Comment</h2> -->\n\n<div title="<h2>Attribute</h2>">Text</div>\n\n`<h2>Code</h2>`';
  project.sections.features = features;
  const result = compile(project, { repoRoot: repo() });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  expect(result.outputs[0].content).toContain(features);
});

test("renders Markdown punctuation in the project name without adding a section", () => {
  const project = input();
  project.identity.name = "## Widgets";
  project.identity.tagline = "Description\n\n## Still text";
  const result = compile(project, { repoRoot: repo() });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  expect(result.outputs[0].content).toContain("<h1>## Widgets</h1>");
  expect(result.outputs[0].content).toContain("<strong>Description ## Still text</strong>");
  expect(result.outputs[0].content.match(/^## /gm)).toHaveLength(8);
});

test("rejects a non-relative license target even when there is no license badge", () => {
  const project = input();
  delete project.identity.badges;
  project.sections.license.path = "https://example.com/LICENSE";
  expect(compile(project, { repoRoot: repo() })).toMatchObject({
    ok: false,
    diagnostics: [{ code: "license-target-unsafe" }],
  });
});

test("allows subsections and keeps commands with backticks fenced", () => {
  const project = input();
  project.sections.features = "### Details";
  project.commands.build = ["printf '%s\\n' '```'", "## shell comment"];
  const result = compile(project, { repoRoot: repo() });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  expect(result.outputs[0].content).toContain("### Details");
  expect(result.outputs[0].content).toContain("````sh\n");
});

test("root README is required and stale output is detected", () => {
  const root = repo();
  const project = input();
  expect(check(project, { repoRoot: root })).toMatchObject({ ok: false, diagnostics: [{ code: "output-missing" }] });
  const result = compile(project, { repoRoot: root });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  expect(writeOutputs(result.outputs, project, { repoRoot: root })).toEqual([]);
  expect(check(project, { repoRoot: root }).ok).toBe(true);
  writeFileSync(join(root, "README.md"), "stale");
  const stale = check(project, { repoRoot: root });
  expect(stale).toMatchObject({ ok: false, diagnostics: [{ code: "output-stale" }] });
  if (!stale.ok) expect(stale.diagnostics[0].message).toContain("line 1");
});

test("writes refuse paths other than root README", () => {
  const root = repo();
  const output = { path: "../escape.md", template: "readme", content: "bad" } as OutputFile;
  expect(writeOutputs([output], input(), { repoRoot: root })[0].code).toBe("write-undeclared");
  expect(existsSync(join(root, "README.md"))).toBe(false);
});

test("refuses the whole write when any output fails the guard", () => {
  const root = repo();
  const project = input();
  const readme = join(root, "README.md");
  writeFileSync(readme, "previous README");
  const valid = { path: "README.md", template: "readme", content: "replacement" } as OutputFile;
  const invalid = { path: "../escape.md", template: "readme", content: "outside" } as OutputFile;
  expect(writeOutputs([valid, invalid], project, { repoRoot: root })).toMatchObject([{ code: "write-undeclared" }]);
  expect(readFileSync(readme, "utf8")).toBe("previous README");
  expect(existsSync(join(root, "..", "escape.md"))).toBe(false);
});

test("direct writes reject extra output declarations without changing the README", () => {
  const root = repo();
  const project = input();
  const result = compile(project, { repoRoot: root });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  const readme = join(root, "README.md");
  writeFileSync(readme, "previous README");
  project.references.outputs.push(project.references.outputs[0]);
  expect(writeOutputs(result.outputs, project, { repoRoot: root })).toMatchObject([{ code: "write-undeclared" }]);
  expect(readFileSync(readme, "utf8")).toBe("previous README");
});

test("rebuilding preserves README permissions", () => {
  const root = repo();
  const project = input();
  const path = join(root, "README.md");
  writeFileSync(path, "old");
  chmodSync(path, 0o664);
  const originalMode = statSync(path).mode & 0o777;
  const result = compile(project, { repoRoot: root });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  expect(writeOutputs(result.outputs, project, { repoRoot: root })).toEqual([]);
  expect(statSync(path).mode & 0o777).toBe(originalMode);
});

test("build and check refuse a symlink in place of the root README", () => {
  const root = repo();
  const project = input();
  const target = join(root, "untouched.md");
  writeFileSync(target, "unchanged");
  symlinkSync(target, join(root, "README.md"));
  const result = compile(project, { repoRoot: root });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  expect(writeOutputs(result.outputs, project, { repoRoot: root })[0].code).toBe("output-unsafe");
  expect(check(project, { repoRoot: root })).toMatchObject({ ok: false, diagnostics: [{ code: "output-unsafe" }] });
  expect(readFileSync(target, "utf8")).toBe("unchanged");
});

test("missing canonical version fails closed", () => {
  const root = repo();
  writeFileSync(join(root, "package.json"), "{}");
  expect(compile(input(), { repoRoot: root })).toMatchObject({
    ok: false,
    diagnostics: [{ code: "fact-missing-version" }],
  });
});

test("remote identity guard checks the canonical repository", () => {
  const root = repo();
  const project = input();
  expect(verifyRepositoryMatch(project, { repoRoot: root })).toEqual([]);
  project.identity.repository = "wrong/repo";
  expect(verifyRepositoryMatch(project, { repoRoot: root })[0].code).toBe("wrong-repository");
  rmSync(join(root, ".git/config"));
  expect(verifyRepositoryMatch(project, { repoRoot: root })[0].code).toBe("origin-unreadable");
});

test("rendering is deterministic", () => {
  expect(render(input(), repo())).toBe(render(input(), repo()));
});
