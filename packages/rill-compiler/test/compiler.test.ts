/**
 * Behavioral tests for the compiler package.
 *
 * These tests prove the acceptance contract: distinct inputs render distinct
 * outputs, every rendered command comes from the input document, invalid input
 * never renders, writes refuse undeclared or escaping paths, and the same
 * inputs always produce byte-identical output.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  check,
  compile,
  readInput,
  verifyRepositoryMatch,
  writeOutputs,
} from "../src/index";
import type { ProjectInput } from "../src/types";

const PACKAGE_ROOT = resolve(import.meta.dir, "..");

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), "rill-compiler-"));
  mkdirSync(join(dir, ".git"), { recursive: true });
  writeFileSync(join(dir, ".git", "config"), `[remote "origin"]\n\turl = https://github.com/acme/widgets.git\n`);
  return dir;
}

function manifests(root: string, extra: Record<string, string> = {}): void {
  mkdirSync(join(root, ".github"), { recursive: true });
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ name: "widgets", version: "1.4.2" }, null, 2),
  );
  writeFileSync(
    join(root, ".github/repo-metadata.json"),
    JSON.stringify(
      {
        identity: { name: "Widgets", maturity: "experimental" },
        readme_markers: ["**Status:** Experimental, version {version}."],
        writable: { description: "A Web widget kit." },
      },
      null,
      2,
    ),
  );
  for (const [path, content] of Object.entries(extra)) {
    const abs = join(root, path);
    mkdirSync(resolve(abs, ".."), { recursive: true });
    writeFileSync(abs, content);
  }
}

function webInput(overrides: Partial<ProjectInput> = {}): ProjectInput {
  return {
    schema_version: 1,
    identity: {
      name: "Widgets",
      tagline: "Build web widgets faster.",
      description: "A Web widget kit for product teams.",
      repository: "acme/widgets",
    },
    kind: "web",
    commands: {
      install: ["bun install"],
      check: ["bun run check"],
      test: ["bun test"],
      run: ["bun run dev"],
    },
    sections: {
      about: { enabled: true, content: "Widgets is a kit." },
      "getting-started": { enabled: true, prerequisites: "Bun 1.x." },
      usage: { enabled: true, content: "Use widgets." },
      "license": { enabled: true, spdx: "MIT", path: "LICENSE" },
    },
    references: {
      "repo-metadata": ".github/repo-metadata.json",
      "package-manifest": "package.json",
      outputs: [{ path: "README.md", template: "readme" }],
    },
    ...overrides,
  } as ProjectInput;
}

function nonWebInput(): ProjectInput {
  return webInput({
    identity: {
      name: "Toolchain CLI",
      tagline: "Run checks without a browser.",
      description: "A command line toolchain for local checks.",
      repository: "acme/toolchain-cli",
      homepage: "https://example.com/toolchain",
    },
    kind: "non-web",
    commands: { install: ["bun install"], check: ["bun run check"], run: ["rill check"] },
    sections: {
      about: { enabled: true, content: "A CLI toolchain." },
      "getting-started": { enabled: true },
      usage: { enabled: true, content: "Run the toolchain." },
      "changelog": { enabled: true, path: "CHANGELOG.md" },
      "acknowledgments": { enabled: true, content: "Thanks to the community." },
      license: { enabled: true, spdx: "Apache-2.0", path: "LICENSE" },
    },
  });
}

describe("input validation", () => {
  test("accepts a well-formed input document", () => {
    const root = repo();
    manifests(root);
    const result = readInput(write(root, "input.json", webInput()), PACKAGE_ROOT);
    expect(result.valid).toBe(true);
  });

  test("rejects an input document with a missing command group", () => {
    const root = repo();
    const bad = webInput();
    delete (bad.commands as Record<string, unknown>).install;
    const result = readInput(write(root, "input.json", bad), PACKAGE_ROOT);
    expect(result.valid).toBe(false);
    if (result.valid) return;
    expect(result.diagnostics.length).toBeGreaterThan(0);
    expect(result.diagnostics.every((d) => d.severity === "error")).toBe(true);
  });

  test("rejects a repository field that is not owner/repo", () => {
    const root = repo();
    manifests(root);
    const bad = webInput();
    bad.identity.repository = "https://github.com/acme/widgets";
    const result = readInput(write(root, "input.json", bad), PACKAGE_ROOT);
    expect(result.valid).toBe(false);
  });

  test("fails closed on unreadable input", () => {
    const result = readInput("/definitely/missing/input.json", PACKAGE_ROOT);
    expect(result.valid).toBe(false);
    if (result.valid) return;
    expect(result.diagnostics[0].code).toBe("input-unreadable");
  });
});

describe("compilation", () => {
  test("renders the README from the input document and manifests", () => {
    const root = repo();
    manifests(root);
    const result = compile(readValid(PACKAGE_ROOT, root, webInput()), { repoRoot: root });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const readme = result.outputs[0].content;
    expect(readme).toContain("<h1>Widgets</h1>");
    expect(readme).toContain("**Status:** Experimental, version 1.4.2.");
    expect(readme).toContain("bun install");
    expect(readme).toContain("## License");
    expect(readme.startsWith("<!-- generated by rill-compiler")).toBe(true);

    // Markdown structure survives rendering: the tagline and description stay
    // separate paragraphs, and the status line is its own paragraph.
    expect(readme).toContain("**Build web widgets faster.**\n\nA Web widget kit for product teams.");
    expect(readme).toContain("A Web widget kit for product teams.\n\n**Status:**");
    // No runaway blank lines anywhere in the document.
    expect(readme).not.toMatch(/\n{4,}/);
  });

  test("omits the prerequisites paragraph without leaving blank lines", () => {
    const root = repo();
    manifests(root);
    const input = webInput();
    delete input.sections["getting-started"].prerequisites;
    const result = compile(readValid(PACKAGE_ROOT, root, input), { repoRoot: root });
    if (!result.ok) throw new Error("expected a successful compile");
    const gettingStarted = /## Getting Started\n([\s\S]*?)### Installation/.exec(result.outputs[0].content);
    expect(gettingStarted).not.toBeNull();
    expect(gettingStarted![1].trim()).toBe("");
  });

  test("renders distinct output for a non-web project with different identity", () => {
    const web = repo();
    manifests(web);
    const nonWeb = repo();
    manifests(nonWeb);

    const webResult = compile(readValid(PACKAGE_ROOT, web, webInput()), { repoRoot: web });
    const nonWebResult = compile(readValid(PACKAGE_ROOT, nonWeb, nonWebInput()), { repoRoot: nonWeb });
    expect(webResult.ok && nonWebResult.ok).toBe(true);
    if (!webResult.ok || !nonWebResult.ok) return;
    expect(webResult.outputs[0].content).not.toBe(nonWebResult.outputs[0].content);
    expect(nonWebResult.outputs[0].content).toContain("<h1>Toolchain CLI</h1>");
    expect(nonWebResult.outputs[0].content).toContain("## Changelog");
    expect(nonWebResult.outputs[0].content).toContain("Apache-2.0");
  });

  test("renders byte-identical output for identical inputs", () => {
    const first = repo();
    const second = repo();
    manifests(first);
    manifests(second);
    const a = compile(readValid(PACKAGE_ROOT, first, webInput()), { repoRoot: first });
    const b = compile(readValid(PACKAGE_ROOT, second, webInput()), { repoRoot: second });
    expect(a.ok && b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.outputs[0].content).toBe(b.outputs[0].content);
  });

  test("optional sections that are not declared do not appear", () => {
    const root = repo();
    manifests(root);
    const result = compile(readValid(PACKAGE_ROOT, root, webInput()), { repoRoot: root });
    if (!result.ok) throw new Error("expected a successful compile");
    expect(result.outputs[0].content).not.toContain("## Changelog");
    expect(result.outputs[0].content).not.toContain("## Configuration");
  });

  test("every documented command comes from the input document", () => {
    const root = repo();
    manifests(root);
    const result = compile(readValid(PACKAGE_ROOT, root, webInput()), { repoRoot: root });
    if (!result.ok) throw new Error("expected a successful compile");
    const readme = result.outputs[0].content;
    const commands = [...readme.matchAll(/```sh\n([^\n]+)\n```/g)].map((m) => m[1]);
    const input = webInput();
    const documented = [...input.commands.install, ...input.commands.check!, ...input.commands.test!, ...input.commands.run!];
    expect(commands.length).toBeGreaterThan(0);
    for (const command of commands) expect(documented).toContain(command);
  });

  test("fails closed when the version source has no version", () => {
    const root = repo();
    mkdirSync(join(root, ".github"), { recursive: true });
    writeFileSync(join(root, "package.json"), JSON.stringify({ name: "widgets" }, null, 2));
    writeFileSync(
      join(root, ".github/repo-metadata.json"),
      JSON.stringify({ identity: { name: "Widgets", maturity: "experimental" }, readme_markers: [] }, null, 2),
    );
    const result = compile(readValid(PACKAGE_ROOT, root, webInput()), { repoRoot: root });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics.some((d) => d.code === "fact-missing-version")).toBe(true);
  });
});

describe("drift check", () => {
  test("check passes when the file matches and fails with a line when stale", () => {
    const root = repo();
    manifests(root);
    const input = readValid(PACKAGE_ROOT, root, webInput());
    const build = compile(input, { repoRoot: root });
    if (!build.ok) throw new Error("expected a successful compile");
    writeFileSync(join(root, "README.md"), build.outputs[0].content.replace("<h1>Widgets</h1>", "<h1>Widgetz</h1>"));

    const result = check(input, { repoRoot: root });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0].code).toBe("output-stale");
    expect(result.diagnostics[0].message).toMatch(/differs from generated output at line \d+/);

    writeFileSync(join(root, "README.md"), build.outputs[0].content);
    expect(check(input, { repoRoot: root }).ok).toBe(true);
  });

  test("check reports a missing declared output instead of passing", () => {
    const root = repo();
    manifests(root);
    const result = check(readValid(PACKAGE_ROOT, root, webInput()), { repoRoot: root });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0].code).toBe("output-missing");
  });

  test("a docs-index output without a header or document list is rejected at the schema, never rendered empty", () => {
    const root = repo();
    manifests(root);
    const input = webInput();
    input.references.outputs.push({ path: "docs/index.md", template: "docs-index" });
    const result = readInput(write(root, "input.json", input), PACKAGE_ROOT);
    expect(result.valid).toBe(false);
    if (result.valid) return;
    expect(result.diagnostics.some((d) => d.code === "input-invalid" && d.message.includes("header"))).toBe(true);
  });
});

describe("safe writes", () => {
  test("writes only declared outputs", () => {
    const root = repo();
    manifests(root);
    const input = readValid(PACKAGE_ROOT, root, webInput());
    const result = compile(input, { repoRoot: root });
    if (!result.ok) throw new Error("expected a successful compile");
    expect(writeOutputs(result.outputs, input, { repoRoot: root })).toEqual([]);
    expect(readFileSync(join(root, "README.md"), "utf8")).toContain("<h1>Widgets</h1>");
  });

  test("refuses a path that is not declared in references.outputs", () => {
    const root = repo();
    manifests(root);
    const input = readValid(PACKAGE_ROOT, root, webInput());
    const result = compile(input, { repoRoot: root });
    if (!result.ok) throw new Error("expected a successful compile");
    result.outputs[0].path = "docs/index.md";
    const diagnostics = writeOutputs(result.outputs, input, { repoRoot: root });
    expect(diagnostics.length).toBeGreaterThan(0);
    expect(diagnostics[0].code).toBe("write-undeclared");
    expect(existsSync(join(root, "docs/index.md"))).toBe(false);
  });

  test("refuses a path that escapes the repository root", () => {
    const root = repo();
    manifests(root);
    const input = readValid(PACKAGE_ROOT, root, webInput());
    const outputs = [{ path: "../escaped.md", content: "x", template: "readme" as const }];
    const diagnostics = writeOutputs(outputs, input, { repoRoot: root });
    expect(diagnostics.length).toBeGreaterThan(0);
  });

  test("refuses every write when any path fails a guard", () => {
    const root = repo();
    manifests(root);
    const input = readValid(PACKAGE_ROOT, root, webInput());
    const declared = { path: "README.md", content: "ok", template: "readme" as const };
    const escaping = { path: "../escaped.md", content: "x", template: "readme" as const };
    const diagnostics = writeOutputs([declared, escaping], input, { repoRoot: root });
    expect(diagnostics.length).toBe(1);
    expect(existsSync(join(root, "README.md"))).toBe(false);
  });
});

describe("repository identity guard", () => {
  test("accepts the checkout whose origin matches the input", () => {
    const root = repo();
    manifests(root);
    expect(verifyRepositoryMatch(readValid(PACKAGE_ROOT, root, webInput()), { repoRoot: root })).toEqual([]);
  });

  test("rejects the wrong repository", () => {
    const root = repo();
    manifests(root);
    const input = webInput();
    input.identity.repository = "someone/else";
    const diagnostics = verifyRepositoryMatch(input, { repoRoot: root });
    expect(diagnostics.length).toBe(1);
    expect(diagnostics[0].code).toBe("wrong-repository");
  });

  test("rejects remote-facing work when the origin cannot be read", () => {
    const root = repo();
    manifests(root);
    writeFileSync(join(root, ".git/config"), "");
    const diagnostics = verifyRepositoryMatch(readValid(PACKAGE_ROOT, root, webInput()), { repoRoot: root });
    expect(diagnostics[0].code).toBe("origin-unreadable");
  });
});

describe("docs-index rendering", () => {
  test("renders the declared documents as a table with links and purposes", () => {
    const root = repo();
    manifests(root);
    const input = webInput();
    input.references.outputs.push({
      path: "docs/index.md",
      template: "docs-index",
      header: "## Documents",
      documents: [
        { title: "Usage guide", path: "guides/usage.md", purpose: "How to run the product" },
      ],
    });
    const generated = compile(readValid(PACKAGE_ROOT, root, input), { repoRoot: root });
    if (!generated.ok) throw new Error(`expected a successful compile: ${JSON.stringify(generated.diagnostics)}`);
    const index = generated.outputs.find((output) => output.template === "docs-index");
    if (!index) throw new Error("no docs-index output");
    expect(index.content).toContain("## Documents");
    expect(index.content).toContain("[Usage guide](guides/usage.md)");
    expect(index.content).toContain("How to run the product");
  });

  test("rejects a docs-index output that declares no header or documents", () => {
    const root = repo();
    manifests(root);
    const input = webInput();
    input.references.outputs.push({ path: "docs/index.md", template: "docs-index" });
    const result = readInput(write(root, "input.json", input), PACKAGE_ROOT);
    expect(result.valid).toBe(false);
  });
});

function write(root: string, name: string, value: unknown): string {
  const path = join(root, name);
  writeFileSync(path, JSON.stringify(value, null, 2));
  return path;
}

function readValid(packageRoot: string, root: string, value: ProjectInput): ProjectInput {
  const result = readInput(write(root, "input.json", value), packageRoot);
  if (!result.valid) throw new Error(`fixture input rejected: ${JSON.stringify(result.diagnostics)}`);
  return result.input;
}
describe("ordered sections", () => {
  test("renders extras in the declared order with correct TOC anchors", () => {
    const root = repo();
    manifests(root);
    const input = webInput();
    input.sections.order = ["about", "extra:install", "getting-started", "usage", "license"];
    input.sections.extra = [
      { id: "install", title: "Install", enabled: true, content: "Add the marketplace and install the plugin.", children: ["Claude Code", "Oh My Pi"] },
    ];
    const result = compile(readValid(PACKAGE_ROOT, root, input), { repoRoot: root });
    if (!result.ok) throw new Error(`expected a successful compile: ${JSON.stringify(result.diagnostics)}`);
    const readme = result.outputs[0].content;
    const headings = [...readme.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    expect(headings).toEqual(["About The Project", "Install", "Getting Started", "Usage", "License"]);
    // The anchor consumers link to must exist as a heading, and the TOC must
    // reference the slug, not the literal title.
    expect(readme).toContain('<a href="#install">Install</a>');
    expect(readme).toContain('<a href="#claude-code">Claude Code</a>');
  });

  test("rejects an order entry that names a section the project does not have", () => {
    const root = repo();
    manifests(root);
    const input = webInput();
    input.sections.order = ["about", "extra:missing"];
    input.sections.extra = [];
    const result = compile(readValid(PACKAGE_ROOT, root, input), { repoRoot: root });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0].code).toBe("order-unknown-section");
    expect(result.diagnostics[0].message).toContain("extra:missing");
  });

  test("omits a disabled extra from both the body and the table of contents", () => {
    const root = repo();
    manifests(root);
    const input = webInput();
    input.sections.extra = [
      { id: "internal-notes", title: "Internal notes", enabled: false, content: "Draft." },
      { id: "install", title: "Install", enabled: true, content: "Install it." },
    ];
    const result = compile(readValid(PACKAGE_ROOT, root, input), { repoRoot: root });
    if (!result.ok) throw new Error("expected a successful compile");
    const readme = result.outputs[0].content;
    expect(readme).toContain("## Install");
    expect(readme).not.toContain("Internal notes");
    // Unlisted extras append after the built-in sections.
    const headings = [...readme.matchAll(/^## (.+)$/gm)].map((m) => m[1]);
    expect(headings[headings.length - 1]).toBe("Install");
  });
});
