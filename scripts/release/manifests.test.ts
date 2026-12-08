import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CANONICAL, MIRRORS, canonicalVersion, checkVersions, refreshLockfile, setVersion, syncVersions } from "./manifests";

/** A throwaway repository whose version-bearing manifests the test owns. */
function scratch(version: string, mirrorVersions: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "rill-release-"));
  writeFileSync(join(root, CANONICAL), JSON.stringify({ name: "rill-framework", version }, null, 2));
  for (const path of MIRRORS) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(
      join(root, path),
      JSON.stringify({ name: "x", version: mirrorVersions[path] ?? version }, null, 2),
    );
  }
  return root;
}

describe("checkVersions", () => {
  test("passes when every mirror matches the canonical version", () => {
    const root = scratch("0.1.5", {});
    try {
      const results = checkVersions(root);
      expect(results).toHaveLength(1);
      expect(results[0]).toMatchObject({ ok: true });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("fails when a mirror drifts", () => {
    const root = scratch("0.1.5", { "packages/rill-compiler/package.json": "0.1.4" });
    try {
      const results = checkVersions(root);
      expect(results.some((r) => !r.ok && r.message.includes("0.1.4"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("fails when the canonical version is malformed", () => {
    const root = scratch("v0.1.5", {});
    try {
      expect(checkVersions(root)[0]).toMatchObject({ ok: false });
      expect(canonicalVersion(root)).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("syncVersions", () => {
  test("writes the canonical version into drifted mirrors", () => {
    const root = scratch("0.2.0", { ".claude-plugin/plugin.json": "0.1.9" });
    try {
      const changed = syncVersions(root);
      expect(changed).toContain(".claude-plugin/plugin.json");
      expect(checkVersions(root).every((r) => r.ok)).toBe(true);
      const mirror = JSON.parse(readFileSync(join(root, ".claude-plugin/plugin.json"), "utf8"));
      expect(mirror.version).toBe("0.2.0");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("is idempotent: a second sync changes nothing", () => {
    const root = scratch("0.2.0", {});
    try {
      expect(syncVersions(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("preserves every other field in the mirror", () => {
    const root = scratch("0.2.0", { "packages/rill-compiler/package.json": "0.1.0" });
    try {
      const path = join(root, "packages/rill-compiler/package.json");
      const before = JSON.parse(readFileSync(path, "utf8"));
      writeFileSync(path, JSON.stringify({ ...before, name: "rill-compiler", license: "MIT" }, null, 2));
      syncVersions(root);
      const after = JSON.parse(readFileSync(path, "utf8"));
      expect(after).toMatchObject({ name: "rill-compiler", license: "MIT", version: "0.2.0" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("setVersion", () => {
  test("writes the canonical manifest and every mirror", () => {
    const root = scratch("0.1.0", {});
    try {
      const changed = setVersion(root, "0.1.1");
      expect(changed).toContain(CANONICAL);
      expect(changed).toContain("packages/rill-compiler/package.json");
      expect(canonicalVersion(root)).toBe("0.1.1");
      expect(checkVersions(root).every((r) => r.ok)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("refuses a malformed version and writes nothing", () => {
    const root = scratch("0.1.0", {});
    try {
      expect(() => setVersion(root, "v0.1.1")).toThrow();
      expect(canonicalVersion(root)).toBe("0.1.0");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("setVersion", () => {
  test("changes only the version bytes, not the file's formatting", () => {
    const root = mkdtempSync(join(tmpdir(), "rill-release-"));
    try {
      const path = join(root, "plugin.json");
      const compact = '{\n  "name": "x",\n  "version": "0.1.0",\n  "author": { "name": "y" }\n}\n';
      writeFileSync(path, compact);
      mkdirSync(join(root, "packages/rill-compiler"), { recursive: true });
      writeFileSync(
        join(root, "packages/rill-compiler/package.json"),
        '{\n  "name": "rill-compiler",\n  "version": "0.1.0"\n}\n',
      );
      mkdirSync(join(root, ".claude-plugin"), { recursive: true });
      writeFileSync(
        join(root, ".claude-plugin/plugin.json"),
        '{\n  "name": "x",\n  "version": "0.1.0"\n}\n',
      );
      setVersion(root, "0.1.1");
      expect(readFileSync(path, "utf8")).toBe(
        '{\n  "name": "x",\n  "version": "0.1.1",\n  "author": { "name": "y" }\n}\n',
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("rewrites the top-level version, not a nested object's version", () => {
    const root = mkdtempSync(join(tmpdir(), "rill-release-"));
    try {
      mkdirSync(join(root, "packages/rill-compiler"), { recursive: true });
      mkdirSync(join(root, ".claude-plugin"), { recursive: true });
      writeFileSync(
        join(root, "plugin.json"),
        '{\n  "name": "x",\n  "dependency": { "version": "9.9.9" },\n  "version": "0.1.0"\n}\n',
      );
      writeFileSync(join(root, "packages/rill-compiler/package.json"), '{ "name": "c", "version": "0.1.0" }\n');
      writeFileSync(join(root, ".claude-plugin/plugin.json"), '{ "name": "x", "version": "0.1.0" }\n');
      setVersion(root, "0.2.0");
      const text = readFileSync(join(root, "plugin.json"), "utf8");
      expect(text).toContain('"dependency": { "version": "9.9.9" }');
      expect(text).toContain('"version": "0.2.0"');
      expect(canonicalVersion(root)).toBe("0.2.0");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("updates a minified manifest without reformatting it", () => {
    const root = mkdtempSync(join(tmpdir(), "rill-release-"));
    try {
      mkdirSync(join(root, "packages/rill-compiler"), { recursive: true });
      mkdirSync(join(root, ".claude-plugin"), { recursive: true });
      writeFileSync(join(root, "plugin.json"), '{"name":"x","version":"0.1.0","a":{"version":"7.7.7"}}');
      writeFileSync(join(root, "packages/rill-compiler/package.json"), '{"name":"c","version":"0.1.0"}');
      writeFileSync(join(root, ".claude-plugin/plugin.json"), '{"name":"x","version":"0.1.0"}');
      setVersion(root, "0.1.1");
      expect(readFileSync(join(root, "plugin.json"), "utf8")).toBe(
        '{"name":"x","version":"0.1.1","a":{"version":"7.7.7"}}',
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("refreshLockfile", () => {
  test("returns null when the lockfile already matches", () => {
    const root = join(import.meta.dir, "../..");
    expect(refreshLockfile(root)).toBeNull();
  });
});
describe("the live Framework checkout", () => {
  const root = join(import.meta.dir, "../..");
  test("all manifests currently agree", () => {
    expect(checkVersions(root).every((r) => r.ok)).toBe(true);
  });
});
