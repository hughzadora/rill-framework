import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CANONICAL_MANIFEST,
  checkEvals,
  checkLinks,
  checkManifests,
  checkSkills,
  checkSourceMap,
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
    expect(results.some((r) => !r.ok && r.message.includes("plugin description"))).toBe(true);
  });

  test("reject a missing canonical manifest", () => {
    const { [CANONICAL_MANIFEST]: _drop, ...rest } = manifests;
    const results = checkManifests(rest);
    expect(results.some((r) => !r.ok && r.message.includes("missing"))).toBe(true);
  });
});

describe("skills", () => {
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
});

describe("links", () => {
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
});

describe("source-of-truth map", () => {
  const exists = () => true;

  test("accept a section whose paths all exist", () => {
    const readme = "## Canonical sources\n\n| A | `plugin.json` |\n\n## Next\n";
    expect(checkSourceMap(readme, "Canonical sources", exists).every((r) => r.ok)).toBe(true);
  });

  test("reject a missing section", () => {
    const results = checkSourceMap("# Readme\n\n## Other\n", "Canonical sources", exists);
    expect(results.some((r) => !r.ok && r.message.includes("no"))).toBe(true);
  });

  test("reject a path that does not exist", () => {
    const readme = "## Canonical sources\n\n`missing/file.json`\n";
    const results = checkSourceMap(readme, "Canonical sources", () => false);
    expect(results.some((r) => !r.ok && r.message.includes("missing path"))).toBe(true);
  });
});
