import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  checkAssets,
  checkProtected,
  checkReadmeMarkers,
  compareRemote,
  pngSize,
  readVersion,
  substituteMarkers,
  validateAgainstSchema,
  type RepoMetadata,
} from "./metadata";

const ROOT = join(import.meta.dir, "..");
const readJson = (p: string) => JSON.parse(readFileSync(join(ROOT, p), "utf8"));

const schema = readJson(".github/repo-metadata.schema.json") as object;
const metadata = readJson(".github/repo-metadata.json") as RepoMetadata;

/** A minimal 1x1 PNG, used where only the header matters. */
const tinyPng = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89,
]);

const valid = (m: unknown) => validateAgainstSchema(schema, m).valid;

describe("repo metadata schema", () => {
  test("accepts the real contract", () => {
    expect(valid(metadata)).toBe(true);
  });

  test("rejects a non-empty homepage that is not https", () => {
    const bad = structuredClone(metadata) as Record<string, any>;
    bad.writable.homepage = "github.com/hughzadora/rill-framework";
    expect(valid(bad)).toBe(false);
  });

  test("accepts an empty homepage when no site exists", () => {
    const m = structuredClone(metadata) as Record<string, any>;
    m.writable.homepage = "";
    expect(valid(m)).toBe(true);
  });

  test("rejects an uppercase or spaced topic", () => {
    const bad = structuredClone(metadata) as Record<string, any>;
    bad.writable.topics = ["Agent Skills"];
    expect(valid(bad)).toBe(false);
  });

  test("rejects duplicate topics", () => {
    const bad = structuredClone(metadata) as Record<string, any>;
    bad.writable.topics = ["agent-skills", "agent-skills"];
    expect(valid(bad)).toBe(false);
  });

  test("rejects an unknown maturity", () => {
    const bad = structuredClone(metadata) as Record<string, any>;
    bad.identity.maturity = "stable";
    expect(valid(bad)).toBe(false);
  });

  test("rejects an asset that is not a PNG path", () => {
    const bad = structuredClone(metadata) as Record<string, any>;
    bad.assets.icon.path = ".claude-plugin/icon.svg";
    expect(valid(bad)).toBe(false);
  });

  test("rejects extra fields so the contract cannot silently grow", () => {
    const bad = structuredClone(metadata) as Record<string, any>;
    bad.writable.website = "https://example.com";
    expect(valid(bad)).toBe(false);
  });
});

describe("version source", () => {
  test("reads the declared version", () => {
    expect(readVersion(ROOT, metadata.identity.version_source)).toBe("0.1.0");
  });

  test("returns null for a missing manifest", () => {
    expect(readVersion(ROOT, "does/not/exist.json")).toBeNull();
  });
});

describe("README markers", () => {
  test("substitutes name, maturity, and version", () => {
    expect(
      substituteMarkers(["**{name}** is {maturity} at {version}."], {
        name: "Rill",
        maturity: "experimental",
        version: "1.2.3",
      }),
    ).toEqual(["**Rill** is experimental at 1.2.3."]);
  });

  test("passes when the README contains every marker", () => {
    const readme = "**Status:** Experimental, version 0.1.0.\n";
    expect(checkReadmeMarkers(readme, metadata, "0.1.0").every((r) => r.ok)).toBe(true);
  });

  test("fails when the status line drifts from the version", () => {
    const readme = "**Status:** Experimental, version 0.0.9.\n";
    const results = checkReadmeMarkers(readme, metadata, "0.1.0");
    expect(results.some((r) => !r.ok)).toBe(true);
  });

  test("fails when the version source is unreadable", () => {
    const results = checkReadmeMarkers("anything", metadata, null);
    expect(results.some((r) => !r.ok)).toBe(true);
  });
});

describe("declared assets", () => {
  const withAssets = (icon: { width: number; height: number; max_bytes: number }) =>
    ({
      ...metadata,
      assets: { icon: { path: "icon.png", ...icon } },
    }) as RepoMetadata;

  test("accepts assets at the exact size", () => {
    const results = checkAssets(
      withAssets({ width: 1, height: 1, max_bytes: 100 }),
      () => tinyPng,
      () => tinyPng.length,
    );
    expect(results.every((r) => r.ok)).toBe(true);
  });

  test("fails on a missing asset", () => {
    const results = checkAssets(withAssets({ width: 1, height: 1, max_bytes: 100 }), () => null, () => null);
    expect(results.some((r) => !r.ok)).toBe(true);
  });

  test("fails on wrong dimensions", () => {
    const results = checkAssets(
      withAssets({ width: 512, height: 512, max_bytes: 100 }),
      () => tinyPng,
      () => tinyPng.length,
    );
    expect(results.some((r) => !r.ok && /512x512/.test(r.message))).toBe(true);
  });

  test("fails when the asset exceeds its byte limit", () => {
    const results = checkAssets(
      withAssets({ width: 1, height: 1, max_bytes: 4 }),
      () => tinyPng,
      () => 100,
    );
    expect(results.some((r) => !r.ok && /100 bytes, over 4/.test(r.message))).toBe(true);
  });

  test("fails when the bytes are not a PNG", () => {
    const results = checkAssets(
      withAssets({ width: 1, height: 1, max_bytes: 100 }),
      () => new Uint8Array([0, 1, 2, 3]),
      () => 4,
    );
    expect(results.some((r) => !r.ok && /not a PNG/.test(r.message))).toBe(true);
  });

  test("pngSize rejects a truncated header", () => {
    expect(pngSize(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
  });

  test("reports success when no assets are declared", () => {
    const results = checkAssets({ ...metadata, assets: undefined }, () => null, () => null);
    expect(results).toEqual([{ ok: true, message: "no assets declared" }]);
  });
});

describe("remote drift", () => {
  const remote = {
    description: metadata.writable.description,
    homepage: metadata.writable.homepage,
    topics: [...metadata.writable.topics],
    visibility: "public",
    is_template: false,
  };

  test("passes when remote matches", () => {
    expect(compareRemote(metadata, remote).every((r) => r.ok)).toBe(true);
  });

  test("compares topics order-insensitively", () => {
    const shuffled = { ...remote, topics: [...remote.topics].reverse() };
    expect(compareRemote(metadata, shuffled).every((r) => r.ok)).toBe(true);
  });

  test("reports description drift", () => {
    const results = compareRemote(metadata, { ...remote, description: "Old description" });
    expect(results.some((r) => !r.ok && r.message.startsWith("description drift"))).toBe(true);
  });

  test("reports homepage drift", () => {
    const results = compareRemote(metadata, { ...remote, homepage: "https://example.com" });
    expect(results.some((r) => !r.ok && r.message.startsWith("homepage drift"))).toBe(true);
  });

  test("reports topics drift including an added topic", () => {
    const results = compareRemote(metadata, { ...remote, topics: [...remote.topics, "extra"] });
    expect(results.some((r) => !r.ok && r.message.startsWith("topics drift"))).toBe(true);
  });

  test("treats a null remote description as drift from a non-empty contract", () => {
    const results = compareRemote(metadata, { ...remote, description: null });
    expect(results.some((r) => !r.ok)).toBe(true);
  });
});

describe("protected settings", () => {
  const remote = {
    description: "",
    homepage: "",
    topics: [],
    visibility: "public",
    is_template: false,
  };

  test("passes when visibility and template flag match", () => {
    expect(checkProtected(metadata, remote).every((r) => r.ok)).toBe(true);
  });

  test("reports a visibility change as protected drift, not a writable one", () => {
    const results = checkProtected(metadata, { ...remote, visibility: "private" });
    expect(results.some((r) => !r.ok && /visibility/.test(r.message))).toBe(true);
    expect(compareRemote(metadata, remote).every((r) => r.message.startsWith("description drift") || r.message.startsWith("homepage drift") || r.message.startsWith("topics drift"))).toBe(true);
  });

  test("reports a template-flag change", () => {
    const results = checkProtected(metadata, { ...remote, is_template: true });
    expect(results.some((r) => !r.ok && /template flag/.test(r.message))).toBe(true);
  });
});
