import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CANONICAL_MANIFEST,
  checkCoverage,
  checkEvals,
  checkHeritage,
  checkLinks,
  checkManifests,
  checkScenarios,
  checkSkills,
  checkSourceMap,
  globExists,
  headings,
  isDependencyPath,
  integrationExists,
  parseFrontmatter,
  sectionBody,
  slug,
  validateAgainstSchema,
} from "./check";

const ROOT = join(import.meta.dir, "..");
const readJson = (p: string) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));

const canonical = readJson(CANONICAL_MANIFEST) as Record<string, unknown>;
const mirror = readJson(".claude-plugin/plugin.json") as Record<string, unknown>;
const claudeMarket = readJson(".claude-plugin/marketplace.json") as Record<string, unknown>;
const agentsMarket = readJson(".agents/plugins/marketplace.json") as Record<string, unknown>;

const evalSchema = readJson("evals/workflow-routing.schema.json") as object;
const evalData = readJson("evals/workflow-routing.json") as {
  evals: Array<{ id: number }>;
};

describe("schema validation", () => {
  test("accepts the real eval fixtures", () => {
    expect(validateAgainstSchema(evalSchema, evalData).valid).toBe(true);
  });

  test("rejects a fixture missing a required key", () => {
    const bad = { skill_name: "rill-workflow", evals: [{ id: 1, prompt: "x", files: [] }] };
    const { valid, errors } = validateAgainstSchema(evalSchema, bad);
    expect(valid).toBe(false);
    expect(errors.join(" ")).toContain("expected_output");
  });

  test("rejects a wrong-typed id", () => {
    const bad = {
      skill_name: "rill-workflow",
      evals: [{ id: "1", prompt: "x", expected_output: "y", files: [] }],
    };
    expect(validateAgainstSchema(evalSchema, bad).valid).toBe(false);
  });
});

describe("eval fixtures", () => {
  test("accept the real file", () => {
    expect(checkEvals(evalSchema, evalData).every((r) => r.ok)).toBe(true);
  });

  test("reject a duplicate id", () => {
    const bad = {
      skill_name: "rill-workflow",
      evals: [
        { id: 1, prompt: "a", expected_output: "b", files: [] },
        { id: 1, prompt: "c", expected_output: "d", files: [] },
      ],
    };
    const results = checkEvals(evalSchema, bad);
    expect(results.some((r) => !r.ok && r.message.includes("duplicate eval ids"))).toBe(true);
  });
});

describe("scenario gate", () => {
  const schema = readJson("evals/scenarios.schema.json") as object;
  const data = readJson("evals/scenarios.json") as { scenarios: unknown[] };
  const skills = ["rill-quick-change", "rill-validate", "rill-deliver", "rill-implement"];

  /** An assertion with the fields the schema requires. */
  function assertion(overrides: Record<string, unknown>): Record<string, unknown> {
    return { description: "an observable outcome", applies_to: ["with-skills", "without-skills"], ...overrides };
  }

  /** A minimal scenario the gate accepts, so each test can break one thing. */
  function scenario(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      id: 1,
      name: "case",
      category: "quick-change",
      skill: "rill-quick-change",
      arms: ["with-skills", "without-skills"],
      prompt: "Fix the typo.",
      fixture: { "README.md": "Contat us\n" },
      setup: [],
      assertions: [
        assertion({ id: "kept", kind: "file_exists", path: "README.md" }),
        assertion({ id: "fixed", kind: "file_contains", path: "README.md", value: "Contact us" }),
        assertion({ id: "gone", kind: "file_lacks", path: "README.md", regex: "Contat us" }),
      ],
      ...overrides,
    };
  }

  function check(overrides: Record<string, unknown> = {}) {
    return checkScenarios(
      schema,
      { kind: "scenarios", skill_name: "rill-evals", scenarios: [scenario(overrides)] },
      skills,
    );
  }

  function messages(results: Array<{ ok: boolean; message: string }>): string {
    return results.map((result) => result.message).join(" | ");
  }

  test("the real scenario file passes", () => {
    const results = checkScenarios(schema, data, [
      "rill-quick-change",
      "rill-validate",
      "rill-deliver",
      "rill-implement",
      "rill-specify",
      "rill-plan",
      "rill-tasks",
      "rill-migration",
      "rill-documentation",
      "rill-heritage",
      "rill",
      "rill-workflow",
      "brainstorming",
      "grilling",
    ]);
    expect(messages(results)).toContain("no vacuous assertions");
  });

  test("a well-formed scenario passes", () => {
    expect(check()[0].ok).toBe(true);
  });

  test("an assertion that targets a file the fixture never creates is rejected", () => {
    const results = check({
      assertions: [
        assertion({ id: "kept", kind: "file_exists", path: "missing.md" }),
        assertion({ id: "gone", kind: "file_lacks", path: "README.md", regex: "Contat", applies_to: ["without-skills"] }),
      ],
    });
    expect(messages(results)).toContain("which the fixture does not create");
  });

  test("a glob that matches no fixture file is rejected", () => {
    const results = check({
      assertions: [
        assertion({ id: "kept", kind: "file_exists", path: "README.md" }),
        assertion({ id: "none", kind: "no_regex_in_files", glob: "*.ts", regex: "skip", applies_to: ["without-skills"] }),
      ],
    });
    expect(messages(results)).toContain("matches no fixture file");
  });

  test("a file_lacks pattern the fixture never contained is rejected", () => {
    const results = check({
      assertions: [
        assertion({ id: "kept", kind: "file_exists", path: "README.md" }),
        assertion({ id: "gone", kind: "file_lacks", path: "README.md", regex: "nowhere", applies_to: ["without-skills"] }),
      ],
    });
    expect(messages(results)).toContain("never contains");
  });

  test("an unknown skill name is rejected", () => {
    expect(messages(check({ skill: "rill-imaginary" }))).toContain("unknown skill");
  });

  test("a scenario that forbids the skill it applies is rejected", () => {
    const results = check({
      assertions: [
        assertion({ id: "kept", kind: "file_exists", path: "README.md" }),
        assertion({
          id: "no",
          kind: "skill_not_consulted_any",
          skills: ["rill-quick-change"],
          applies_to: ["without-skills"],
        }),
      ],
    });
    expect(messages(results)).toContain("forbids the skill the scenario applies");
  });

  test("an arm with no assertion is rejected", () => {
    const results = check({
      arms: ["with-skills", "without-skills", "with-skills-uninvoked"],
      assertions: [assertion({ id: "kept", kind: "file_exists", path: "README.md" })],
    });
    expect(messages(results)).toContain("with no assertion that applies to it");
  });

  test("a scenario with no control-arm assertion is rejected", () => {
    const results = check({
      arms: ["with-skills", "without-skills"],
      assertions: [assertion({ id: "kept", kind: "file_exists", path: "README.md", applies_to: ["with-skills"] })],
    });
    expect(messages(results)).toContain("no assertion that applies to the control arm");
  });

  test("an assertion that applies to an arm the scenario does not run is rejected", () => {
    const results = check({
      arms: ["with-skills", "without-skills"],
      assertions: [
        assertion({ id: "kept", kind: "file_exists", path: "README.md" }),
        assertion({ id: "extra", kind: "file_exists", path: "README.md", applies_to: ["with-skills-uninvoked"] }),
      ],
    });
    expect(messages(results)).toContain("which the scenario does not run");
  });
});

describe("manifest consistency", () => {
  const manifests = {
    [CANONICAL_MANIFEST]: canonical,
    ".claude-plugin/plugin.json": mirror,
    ".claude-plugin/marketplace.json": claudeMarket,
    ".agents/plugins/marketplace.json": agentsMarket,
  };

  test("accept the real manifests", () => {
    expect(checkManifests(manifests).every((r) => r.ok)).toBe(true);
  });

  test("reject a mirror whose version drifted", () => {
    const drifted = {
      ...manifests,
      ".claude-plugin/plugin.json": { ...mirror, version: "9.9.9" },
    };
    const results = checkManifests(drifted);
    expect(results.some((r) => !r.ok && r.message.includes("version"))).toBe(true);
  });

  test("reject a marketplace entry with a stale description", () => {
    const drifted = {
      ...manifests,
      ".claude-plugin/marketplace.json": {
        ...claudeMarket,
        plugins: [{ ...(claudeMarket.plugins as object[])[0], description: "old copy" }],
      },
    };
    const results = checkManifests(drifted);
    expect(results.some((r) => !r.ok && r.message.includes("description"))).toBe(true);
  });

  test("reject a missing canonical manifest", () => {
    const { [CANONICAL_MANIFEST]: _drop, ...rest } = manifests;
    const results = checkManifests(rest);
    expect(results.some((r) => !r.ok && r.message.includes("missing"))).toBe(true);
  });

  test("reject a null catalog or entry without crashing", () => {
    const nullCatalog = checkManifests({
      [CANONICAL_MANIFEST]: canonical,
      ".claude-plugin/marketplace.json": null as unknown as Record<string, unknown>,
    });
    expect(nullCatalog.some((r) => !r.ok && r.message.includes("not a JSON object"))).toBe(true);
    const nullEntry = checkManifests({
      [CANONICAL_MANIFEST]: canonical,
      ".claude-plugin/marketplace.json": { plugins: [null] },
    });
    expect(nullEntry.some((r) => !r.ok && r.message.includes("not an object"))).toBe(true);
  });

  test("reject duplicate catalog entries for this plugin", () => {
    const results = checkManifests({
      ...manifests,
      ".claude-plugin/marketplace.json": {
        name: "rill-framework",
        plugins: [
          { name: "rill-framework", description: canonical.description },
          { name: "rill-framework", description: "stale" },
        ],
      },
    });
    expect(results.some((r) => !r.ok && r.message.includes("2 entries"))).toBe(true);
  });

  test("reject a canonical field with the wrong type", () => {
    const results = checkManifests({
      ...manifests,
      [CANONICAL_MANIFEST]: { ...canonical, description: 7 },
    });
    expect(results.some((r) => !r.ok && r.message.includes("not a non-empty string"))).toBe(true);
  });

  test("reject a canonical manifest missing a required field", () => {
    const { repository: _drop, ...withoutRepository } = canonical;
    const results = checkManifests({
      ...manifests,
      [CANONICAL_MANIFEST]: withoutRepository,
      ".claude-plugin/plugin.json": { ...mirror, repository: undefined },
    });
    expect(results.some((r) => !r.ok && r.message.includes("does not define repository"))).toBe(true);
  });

  test("accept a catalog source given as a repo or url", () => {
    for (const source of [
      { source: "github", repo: "owner/repo" },
      { source: "url", url: "https://example.com/plugin.git" },
    ]) {
      const results = checkManifests({
        ...manifests,
        ".claude-plugin/marketplace.json": {
          name: "rill-framework",
          plugins: [{ name: "rill-framework", description: canonical.description, source }],
        },
      });
      expect(results.every((r) => r.ok)).toBe(true);
    }
  });

  test("compare manifest objects regardless of key order", () => {
    const results = checkManifests({
      [CANONICAL_MANIFEST]: {
        ...canonical,
        author: { name: "A", url: "https://example.com" },
      },
      ".claude-plugin/plugin.json": {
        ...mirror,
        author: { url: "https://example.com", name: "A" },
      },
    });
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("reject a mirror that omits a shared field", () => {
    const { license: _drop, ...withoutLicense } = mirror;
    const results = checkManifests({
      ...manifests,
      ".claude-plugin/plugin.json": withoutLicense,
    });
    expect(results.some((r) => !r.ok && r.message.includes("omits license"))).toBe(true);
  });

  test("reject a mirror whose license drifted", () => {
    const results = checkManifests({
      ...manifests,
      ".claude-plugin/plugin.json": { ...mirror, license: "Apache-2.0" },
    });
    expect(results.some((r) => !r.ok && r.message.includes("license"))).toBe(true);
  });

  test("reject a catalog with no entry for this plugin", () => {
    const results = checkManifests({
      ...manifests,
      ".claude-plugin/marketplace.json": {
        name: "someone-else",
        plugins: [{ name: "other", description: "x" }],
      },
    });
    expect(results.some((r) => !r.ok && r.message.includes('no plugin entry named'))).toBe(true);
  });

  test("reject an agent catalog entry that omits its format fields", () => {
    const results = checkManifests({
      ...manifests,
      ".agents/plugins/marketplace.json": {
        name: "rill-framework",
        plugins: [{ name: "rill-framework", source: { source: "local", path: "./" } }],
      },
    });
    expect(results.some((r) => !r.ok && r.message.includes("omits policy"))).toBe(true);
    expect(results.some((r) => !r.ok && r.message.includes("omits category"))).toBe(true);
  });

  test("reject an agent catalog entry with an unknown installation policy", () => {
    const results = checkManifests({
      ...manifests,
      ".agents/plugins/marketplace.json": {
        name: "rill-framework",
        plugins: [
          {
            name: "rill-framework",
            source: { source: "local", path: "./" },
            policy: { installation: "SOMETIMES", authentication: "ON_INSTALL" },
            category: "Development",
          },
        ],
      },
    });
    expect(results.some((r) => !r.ok && r.message.includes("not a known value"))).toBe(true);
  });

  test("reject a stale description on an agent catalog entry", () => {
    const results = checkManifests({
      ...manifests,
      ".agents/plugins/marketplace.json": {
        ...agentsMarket,
        plugins: [
          { ...(agentsMarket.plugins as object[])[0], description: "old copy" },
        ],
      },
    });
    expect(results.some((r) => !r.ok && r.message.includes("description"))).toBe(true);
  });

  test("reject an empty catalog", () => {
    const results = checkManifests({
      ...manifests,
      ".claude-plugin/marketplace.json": { name: "rill-framework", plugins: [] },
    });
    expect(results.some((r) => !r.ok && r.message.includes("no plugin entry"))).toBe(true);
  });

  test("reject a plugins value that is not an array", () => {
    const results = checkManifests({
      ...manifests,
      ".claude-plugin/marketplace.json": { name: "rill-framework", plugins: {} },
    });
    expect(results.some((r) => !r.ok && r.message.includes("not an array"))).toBe(true);
  });

  test("accept a catalog that also lists another plugin", () => {
    const results = checkManifests({
      ...manifests,
      ".claude-plugin/marketplace.json": {
        ...claudeMarket,
        plugins: [
          { name: "other", description: "another plugin" },
          ...(claudeMarket.plugins as object[]),
        ],
      },
    });
    expect(results.every((r) => r.ok)).toBe(true);
  });
});

describe("skills", () => {
  test("require explicit user invocation when checking the Rill bundle", () => {
    const path = "skills/demo/SKILL.md";
    const text = "---\nname: demo\ndescription: Does a thing.\n";
    expect(checkSkills([{ path, text: `${text}disable-model-invocation: true\n---\n` }], true).every((r) => r.ok)).toBe(true);
    for (const flag of ["", "disable-model-invocation: false\n"]) {
      const results = checkSkills([{ path, text: `${text}${flag}---\n` }], true);
      expect(results.some((r) => !r.ok && r.message.includes("must disable model invocation"))).toBe(true);
    }
  });

  test("accept a well-formed skill", () => {
    const results = checkSkills([
      { path: "skills/demo/SKILL.md", text: "---\nname: demo\ndescription: Does a thing.\n---\n\n# Demo\n" },
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("reject a name that does not match the directory", () => {
    const results = checkSkills([
      { path: "skills/demo/SKILL.md", text: "---\nname: other\ndescription: x\n---\n" },
    ]);
    expect(results.some((r) => !r.ok && r.message.includes("does not match"))).toBe(true);
  });

  test("reject a duplicate skill name", () => {
    const file = "---\nname: demo\ndescription: x\n---\n";
    const results = checkSkills([
      { path: "skills/demo/SKILL.md", text: file },
      { path: "skills/demo2/SKILL.md", text: "---\nname: demo\ndescription: y\n---\n" },
    ]);
    expect(results.some((r) => !r.ok && r.message.includes("duplicate skill name"))).toBe(true);
  });

  test("reject missing frontmatter", () => {
    const results = checkSkills([{ path: "skills/demo/SKILL.md", text: "# No frontmatter\n" }]);
    expect(results.some((r) => !r.ok && r.message.includes("no YAML frontmatter"))).toBe(true);
  });

  test("reject an empty description", () => {
    const results = checkSkills([
      { path: "skills/demo/SKILL.md", text: "---\nname: demo\ndescription:   \n---\n" },
    ]);
    expect(results.some((r) => !r.ok && r.message.includes("no description"))).toBe(true);
  });

  test("ignore a YAML inline comment after an unquoted value", () => {
    const results = checkSkills([
      {
        path: "skills/demo/SKILL.md",
        text: "---\nname: demo # note\ndescription: A valid skill.\n---\n",
      },
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("accept quoted frontmatter values and CRLF line endings", () => {
    const results = checkSkills([
      {
        path: "skills/demo/SKILL.md",
        text: '---\r\nname: "demo"\r\ndescription: "Does a thing."\r\n---\r\n',
      },
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
  });
});

describe("frontmatter parsing", () => {
  test("unquotes single and double quoted values", () => {
    expect(parseFrontmatter("---\nname: 'demo'\ndescription: \"x: y\"\n---\n")).toEqual({
      name: "demo",
      description: "x: y",
    });
  });

  test("returns null without a closing delimiter", () => {
    expect(parseFrontmatter("---\nname: demo\n")).toBeNull();
  });
});

describe("links", () => {
  test("exclude dependency paths at any depth", () => {
    expect(isDependencyPath("packages/rill-compiler/node_modules/ajv/README.md")).toBe(true);
    expect(isDependencyPath("node_modules/ajv/README.md")).toBe(true);
    expect(isDependencyPath("packages/rill-compiler/src/index.ts")).toBe(false);
  });

  test("reject a missing relative target", () => {
    const results = checkLinks([
      { path: "skills/rill/SKILL.md", text: "[gone](references/nope.md)" },
    ]);
    expect(results.some((r) => !r.ok && r.message.includes("missing"))).toBe(true);
  });

  test("reject a missing heading anchor", () => {
    const results = checkLinks([
      { path: "skills/rill/SKILL.md", text: "[bad](references/principles.md#no-such-heading)" },
    ]);
    expect(results.some((r) => !r.ok && r.message.includes("missing anchor"))).toBe(true);
  });

  test("ignore links inside fenced code", () => {
    const results = checkLinks([
      { path: "skills/rill/SKILL.md", text: "```\n[gone](references/nope.md)\n```\n" },
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("accept an external URL without fetching it", () => {
    const results = checkLinks([
      { path: "skills/rill/SKILL.md", text: "[up](https://example.com/none)" },
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("reject a titled link to a missing target", () => {
    const results = checkLinks([
      { path: "skills/rill/SKILL.md", text: '[gone](references/nope.md "Title")' },
    ]);
    expect(results.some((r) => !r.ok && r.message.includes("references/nope.md"))).toBe(true);
  });

  test("reject a reference-style link whose definition is missing a file", () => {
    const results = checkLinks([
      {
        path: "skills/rill/SKILL.md",
        text: "[text][ref]\n\n[ref]: references/nope.md\n",
      },
    ]);
    expect(results.some((r) => !r.ok && r.message.includes("references/nope.md"))).toBe(true);
  });

  test("reject an HTML anchor to a missing target", () => {
    const results = checkLinks([
      { path: "skills/rill/SKILL.md", text: '<a href="references/nope.md">x</a>' },
    ]);
    expect(results.some((r) => !r.ok && r.message.includes("references/nope.md"))).toBe(true);
  });

  test("keep balanced parentheses inside a destination", () => {
    const results = checkLinks([
      { path: "skills/rill/SKILL.md", text: "[x](references/foo(bar).md)" },
    ]);
    expect(results.some((r) => !r.ok && r.message.includes("foo(bar).md"))).toBe(true);
  });

  test("ignore links inside inline code", () => {
    const results = checkLinks([
      { path: "skills/rill/SKILL.md", text: "`[gone](references/nope.md)`\n" },
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("ignore links inside indented code", () => {
    const results = checkLinks([
      { path: "skills/rill/SKILL.md", text: "Text\n\n    [gone](references/nope.md)\n" },
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("ignore links inside tilde fences", () => {
    const results = checkLinks([
      { path: "skills/rill/SKILL.md", text: "~~~\n[gone](references/nope.md)\n~~~\n" },
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("resolve an angle-bracket destination", () => {
    const results = checkLinks([
      { path: "skills/rill/SKILL.md", text: "[x](<references/nope.md>)" },
    ]);
    expect(results.some((r) => !r.ok && r.message.includes("references/nope.md"))).toBe(true);
  });

  test("check a link indented under a list item", () => {
    const results = checkLinks([
      { path: "skills/rill/SKILL.md", text: "- item\n\n    [gone](references/nope.md)\n" },
    ]);
    expect(results.some((r) => !r.ok && r.message.includes("references/nope.md"))).toBe(true);
  });

  test("reject an HTML image with a missing src", () => {
    const results = checkLinks([
      { path: "README.md", text: '<img src="assets/nope.png" alt="x">' },
    ]);
    expect(results.some((r) => !r.ok && r.message.includes("assets/nope.png"))).toBe(true);
  });

  test("check the destination around a nested image link", () => {
    const results = checkLinks([
      {
        path: "README.md",
        text: "[![alt](plugin.json)](references/nope.md)",
      },
    ]);
    expect(results.some((r) => !r.ok && r.message.includes("references/nope.md"))).toBe(true);
  });

  test("check a shortcut reference link", () => {
    const results = checkLinks([
      { path: "README.md", text: "[ref]\n\n[ref]: references/nope.md\n" },
    ]);
    expect(results.some((r) => !r.ok && r.message.includes("references/nope.md"))).toBe(true);
  });

  test("check an unquoted HTML attribute", () => {
    const results = checkLinks([
      { path: "README.md", text: "<a href=references/nope.md>bad</a>" },
    ]);
    expect(results.some((r) => !r.ok && r.message.includes("references/nope.md"))).toBe(true);
  });

  test("ignore links inside HTML comments", () => {
    const results = checkLinks([
      { path: "README.md", text: '<!-- <img src="missing.png"> -->' },
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("ignore links inside multi-backtick code spans", () => {
    const results = checkLinks([
      { path: "README.md", text: "``[x](missing.md)``\n" },
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("ignore links inside a fence indented under a list item", () => {
    const results = checkLinks([
      { path: "README.md", text: "- item\n\n    ```md\n    [x](missing.md)\n    ```\n" },
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("keep an angle-bracket reference target that contains a space", () => {
    const results = checkLinks([
      { path: "README.md", text: "[x][r]\n\n[r]: <missing file.md>\n" },
    ]);
    expect(results.some((r) => !r.ok && r.message.includes("missing file.md"))).toBe(true);
  });

  test("read an attribute by name, not a matching substring in another value", () => {
    const results = checkLinks([
      {
        path: "README.md",
        text: '<a href="plugin.json" data-note="href=missing.md">x</a>',
      },
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
  });
});

describe("heading anchors", () => {
  test("keep underscores and unicode letters in slugs", () => {
    expect(slug("Type system_discipline")).toBe("type-system_discipline");
    expect(slug("类型 Contracts")).toBe("类型-contracts");
  });

  // These pin the anchor order: HTML is stripped after Markdown links, so the
  // PR #83 regression that reordered them cannot silently change anchors.
  test("strip markdown link syntax before html tags", () => {
    expect(slug("[<img src=x>](http://example.com)")).toBe("");
    expect(slug("[<a](>)")).toBe("a");
    expect(slug("<[>](a)")).toBe("");
    expect(slug("]![i](p)!</b>[x](u)")).toBe("x");
  });

  test("remove nested html tags that appear once an outer tag is gone", () => {
    expect(slug("<em>Type</em> system")).toBe("type-system");
    expect(slug("<span><strong>A</strong> B</span>")).toBe("a-b");
  });

  test("find a section body at any heading level and stop at the next same-or-higher level", () => {
    const text = "## Outer\n\nkeep this\n\n### Inner\n\nnested\n\n## Next\n\nnot this\n";
    expect(sectionBody(text, "Outer")).toContain("keep this");
    expect(sectionBody(text, "Outer")).toContain("nested");
    expect(sectionBody(text, "Outer")).not.toContain("not this");
    expect(sectionBody(text, "Inner")).toContain("nested");
    expect(sectionBody(text, "Inner")).not.toContain("not this");
    expect(sectionBody(text, "Missing")).toBeNull();
  });

  test("suffix duplicate headings", () => {
    expect([...headings("# A\n## A\n### A\n")].sort()).toEqual(["a", "a-1", "a-2"]);
  });

  test("ignore headings inside fences", () => {
    expect(headings("```\n# Fake\n```\n\n# Real\n").has("real")).toBe(true);
    expect(headings("```\n# Fake\n```\n\n# Real\n").has("fake")).toBe(false);
  });

  test("skip an image-only heading that has no anchor text", () => {
    expect(headings("# ![alt](img.png)\n").has("")).toBe(false);
  });

  test("recognize a setext heading", () => {
    expect(headings("Existing\n-------\n").has("existing")).toBe(true);
    expect(headings("Existing\n=======\n").has("existing")).toBe(true);
  });
});

describe("source-of-truth map", () => {
  const exists = () => true;

  test("accept a section whose paths all exist", () => {
    const readme = "## Canonical sources\n\n| Artifact | Validation |\n| --- | --- |\n| `plugin.json` | check |\n\n## Next\n";
    expect(checkSourceMap(readme, "Canonical sources", exists).every((r) => r.ok)).toBe(true);
  });

  test("reject a missing section", () => {
    const results = checkSourceMap("# Readme\n\n## Other\n", "Canonical sources", exists);
    expect(results.some((r) => !r.ok && r.message.includes("no"))).toBe(true);
  });

  test("reject a path that does not exist", () => {
    const readme = "## Canonical sources\n\n| Artifact | Validation |\n| --- | --- |\n| `missing/file.json` | check |\n";
    const results = checkSourceMap(readme, "Canonical sources", () => false);
    expect(results.some((r) => !r.ok && r.message.includes("missing path"))).toBe(true);
  });

  test("ignore a heading that appears only inside a code fence", () => {
    const readme = "```\n## Canonical sources\n```\n\n## Other\n";
    const results = checkSourceMap(readme, "Canonical sources", exists);
    expect(results.some((r) => !r.ok && r.message.includes("no"))).toBe(true);
  });

  test("reject a row with no backticked artifact path", () => {
    const readme = "## Canonical sources\n\n| Artifact | Validation |\n| --- | --- |\n| prose | check |\n";
    const results = checkSourceMap(readme, "Canonical sources", exists);
    expect(results.some((r) => !r.ok && r.message.includes("no artifact path"))).toBe(true);
  });

  test("reject a row with the wrong number of cells", () => {
    const readme = "## Canonical sources\n\n| Artifact | Kind | Validation |\n| --- | --- | --- |\n| `plugin.json` | Contract |\n";
    const results = checkSourceMap(readme, "Canonical sources", exists);
    expect(results.some((r) => !r.ok && r.message.includes("cells"))).toBe(true);
  });

  test("reject a row with no validation", () => {
    const readme = "## Canonical sources\n\n| Artifact | Validation |\n| --- | --- |\n| `plugin.json` |  |\n";
    const results = checkSourceMap(readme, "Canonical sources", exists);
    expect(results.some((r) => !r.ok && r.message.includes("no validation"))).toBe(true);
  });

  const sixColumns = ["Artifact", "Kind", "Authority", "Consumers", "Change impact", "Validation"];

  test("reject a table missing the documented columns", () => {
    const readme = "## Canonical sources\n\n| Artifact | Validation |\n| --- | --- |\n| `plugin.json` | check |\n";
    const results = checkSourceMap(readme, "Canonical sources", exists, sixColumns);
    expect(results.some((r) => !r.ok && r.message.includes("expected"))).toBe(true);
  });

  test("accept the documented six columns", () => {
    const readme =
      "## Canonical sources\n\n| Artifact | Kind | Authority | Consumers | Change impact | Validation |\n| --- | --- | --- | --- | --- | --- |\n| `plugin.json` | Contract | canonical | mirror | update mirror | check |\n";
    expect(checkSourceMap(readme, "Canonical sources", exists, sixColumns).every((r) => r.ok)).toBe(true);
  });

  test("accept a table without outer pipes", () => {
    const readme =
      "## Canonical sources\n\nArtifact | Kind | Authority | Consumers | Change impact | Validation\n--- | --- | --- | --- | --- | ---\n`plugin.json` | Contract | canonical | mirror | update mirror | check\n";
    expect(checkSourceMap(readme, "Canonical sources", exists, sixColumns).every((r) => r.ok)).toBe(true);
  });

  test("do not split a cell at an escaped pipe", () => {
    const readme =
      "## Canonical sources\n\n| Artifact | Kind | Authority | Consumers | Change impact | Validation |\n| --- | --- | --- | --- | --- | --- |\n| `plugin.json` | b | c | d | e | `rg x \\| wc -l` |\n";
    expect(checkSourceMap(readme, "Canonical sources", exists, sixColumns).every((r) => r.ok)).toBe(true);
  });

  test("check a glob path against the real tree", () => {
    const ok = "## Canonical sources\n\n| Artifact | Validation |\n| --- | --- |\n| `skills/*/SKILL.md` | check |\n";
    expect(checkSourceMap(ok, "Canonical sources", exists).every((r) => r.ok)).toBe(true);
    const bad = "## Canonical sources\n\n| Artifact | Validation |\n| --- | --- |\n| `skills/*/NOPE.md` | check |\n";
    expect(
      checkSourceMap(bad, "Canonical sources", exists).some((r) => !r.ok && r.message.includes("glob")),
    ).toBe(true);
  });
});

describe("globExists", () => {
  test("matches a recursive ** pattern", () => {
    expect(globExists("skills/**/SKILL.md")).toBe(true);
  });

  test("matches a single-segment wildcard", () => {
    expect(globExists("skills/*/SKILL.md")).toBe(true);
  });

  test("requires a file when the pattern ends in a name", () => {
    expect(globExists("skills/*")).toBe(false);
  });

  test("does not crash on a missing subtree", () => {
    expect(globExists("nope/**")).toBe(false);
    expect(globExists("skills/nope/*.md")).toBe(false);
  });

  test("matches an extension glob", () => {
    expect(globExists("skills/rill/*.md")).toBe(true);
  });
});

describe("heritage register", () => {
  const heritageSchema = readJson("skills/rill-heritage/references/register.schema.json") as object;
  const entry = (over: Record<string, unknown> = {}) => ({
    id: "demo",
    name: "demo",
    category: "tool",
    relation: "direct",
    status: "active",
    purpose: "Does a thing.",
    source: { url: "https://example.com" },
    license: { spdx: "MIT" },
    integration: ["plugin.json"],
    version_source: "package.json devDependencies",
    follow_up: "Recheck quarterly.",
    ...over,
  });
  const register = (...entries: Array<Record<string, unknown>>) => ({
    schema_version: 1,
    entries,
  });
  const exists = () => true;

  test("accept the real register", () => {
    const data = readJson("skills/rill-heritage/references/register.json");
    const dependencies = ["package.json", "packages/rill-compiler/package.json"].flatMap((path) => {
      const pkg = readJson(path) as { dependencies?: object; devDependencies?: object };
      return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    });
    const results = checkHeritage(heritageSchema, data, exists, dependencies);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("reject a duplicate id", () => {
    const results = checkHeritage(heritageSchema, register(entry(), entry()), exists);
    expect(results.some((r) => !r.ok && r.message.includes("duplicate heritage ids"))).toBe(true);
  });

  test("reject a missing integration path", () => {
    const results = checkHeritage(heritageSchema, register(entry()), () => false);
    expect(
      results.some((r) => !r.ok && r.message.includes("does not resolve to a file")),
    ).toBe(true);
  });

  test("reject a directory as an integration path", () => {
    expect(integrationExists(".")).toBe(false);
    expect(integrationExists("skills")).toBe(false);
    expect(integrationExists("plugin.json")).toBe(true);
  });

  test("reject a direct dependency with no active entry", () => {
    const results = checkHeritage(heritageSchema, register(entry()), exists, ["zod"]);
    expect(
      results.some((r) => !r.ok && r.message.includes('"zod" has no active heritage entry')),
    ).toBe(true);
  });

  test("do not let a retired entry cover an active dependency", () => {
    const results = checkHeritage(
      heritageSchema,
      register(entry({ name: "ajv", status: "retired" })),
      exists,
      ["ajv"],
    );
    expect(
      results.some((r) => !r.ok && r.message.includes('"ajv" has no active heritage entry')),
    ).toBe(true);
  });

  test("require version_source and follow_up", () => {
    const { version_source: _v, ...withoutVersion } = entry();
    expect(
      checkHeritage(heritageSchema, register(withoutVersion), exists).some((r) =>
        r.message.includes("version_source"),
      ),
    ).toBe(true);
    const { follow_up: _f, ...withoutFollowUp } = entry();
    expect(
      checkHeritage(heritageSchema, register(withoutFollowUp), exists).some((r) =>
        r.message.includes("follow_up"),
      ),
    ).toBe(true);
  });

  test("let a rejected idea record no integration but require its decision date", () => {
    const rejected = entry({
      relation: "rejected",
      status: "retired",
      integration: undefined,
      decided: "2026-01-15",
    });
    const withoutIntegration = { ...rejected };
    delete (withoutIntegration as Record<string, unknown>).integration;
    expect(
      checkHeritage(heritageSchema, register(withoutIntegration), exists, []).every((r) => r.ok),
    ).toBe(true);

    const withoutDecision = { ...withoutIntegration };
    delete (withoutDecision as Record<string, unknown>).decided;
    expect(
      checkHeritage(heritageSchema, register(withoutDecision), exists, []).some((r) =>
        r.message.includes("decided"),
      ),
    ).toBe(true);
  });

  test("reject an impossible calendar date", () => {
    const results = checkHeritage(
      heritageSchema,
      register(entry({ source: { url: "https://example.com", retrieved: "2026-13-45" } })),
      exists,
    );
    expect(results.some((r) => !r.ok && r.message.includes("not a real date"))).toBe(true);
  });

  test("apply the README pin only to the pstack source", () => {
    const pin = "ab87fbc2134ca71833bfb23e44ac4cb398960053";
    const other = register(
      entry({
        id: "other",
        name: "other",
        source: {
          url: "https://github.com/cursor/plugins/tree/main/other",
          revision: "deadbeef",
        },
        version_source: "Revision pinned in the source URL",
      }),
    );
    expect(checkHeritage(heritageSchema, other, exists, [], pin).every((r) => r.ok)).toBe(true);
  });

  test("accept a registry name that differs in case from the dependency key", () => {
    const results = checkHeritage(
      heritageSchema,
      register(entry({ name: "Eta", version_source: "package.json devDependencies" })),
      exists,
      ["eta"],
    );
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("reject an entry claiming a package.json version that is not a dependency", () => {
    const results = checkHeritage(
      heritageSchema,
      register(entry({ version_source: "package.json devDependencies" })),
      exists,
      [],
    );
    expect(results.some((r) => !r.ok && r.message.includes("not a direct dependency"))).toBe(true);
  });

  test("reject a register revision that differs from the README pin", () => {
    const pin = "ab87fbc2134ca71833bfb23e44ac4cb398960053";
    const data = register(
      entry({
        id: "pstack",
        name: "pstack",
        source: {
          url: "https://github.com/cursor/plugins/tree/main/pstack",
          revision: "deadbeef",
        },
      }),
    );
    const results = checkHeritage(heritageSchema, data, exists, [], pin);
    expect(results.some((r) => !r.ok && r.message.includes("differs from the README pin"))).toBe(true);
  });

  test("reject an entry that fails the schema", () => {
    const { purpose: _drop, ...withoutPurpose } = entry();
    const results = checkHeritage(heritageSchema, register(withoutPurpose), exists);
    expect(results.some((r) => !r.ok && r.message.includes("fails schema"))).toBe(true);
  });

  test("reject a non-https source", () => {
    const results = checkHeritage(
      heritageSchema,
      register(entry({ source: { url: "http://example.com" } })),
      exists,
    );
    expect(results.some((r) => !r.ok && r.message.includes("fails schema"))).toBe(true);
  });
});

describe("coverage", () => {
  const row =
    "| [P](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-x/SKILL.md) | somewhere |";
  test("accept matching counts", () => {
    expect(checkCoverage(1, row).every((r) => r.ok)).toBe(true);
  });

  test("reject a count mismatch", () => {
    const results = checkCoverage(2, row);
    expect(results.some((r) => !r.ok && r.message.includes("2 principles"))).toBe(true);
  });

  test("reject an empty coverage table", () => {
    const results = checkCoverage(1, "| nothing |");
    expect(results.some((r) => !r.ok && r.message.includes("no principle rows"))).toBe(true);
  });

  test("reject duplicate principle rows", () => {
    const results = checkCoverage(2, `${row}\n${row}`);
    expect(results.some((r) => !r.ok && r.message.includes("repeats"))).toBe(true);
  });

  test("reject a row that is not at the pinned revision", () => {
    const pinned = "ab87fbc2134ca71833bfb23e44ac4cb398960053";
    expect(checkCoverage(1, row, pinned).every((r) => r.ok)).toBe(true);
    const other = row.replace(pinned, "deadbeef");
    const results = checkCoverage(1, other, pinned);
    expect(results.some((r) => !r.ok && r.message.includes("pinned upstream revision"))).toBe(true);
  });
});
