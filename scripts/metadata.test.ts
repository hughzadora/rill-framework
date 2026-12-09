import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  checkAssets,
  checkProtected,
  checkReadmeMarkers,
  compareRemote,
  checkSyncTarget,
  readOrigin,
  remoteSlug,
  pngSize,
  readVersion,
  substituteMarkers,
  syncRemote,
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
    // Asserted against the manifest's own declared version, so a release bump
    // does not fail this test for the wrong reason.
    const declared = readJson("plugin.json") as { version?: string };
    expect(readVersion(ROOT, metadata.identity.version_source)).toBe(declared.version);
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

describe("sync target", () => {
  test.each([
    "https://github.com/hughzadora/rill-framework.git",
    "git@github.com:hughzadora/rill-framework.git",
    "ssh://git@github.com/hughzadora/rill-framework.git",
  ])("parses GitHub origin %s", (url) => {
    expect(remoteSlug(url)).toBe("hughzadora/rill-framework")
  })

  test("rejects an unrelated host or malformed URL", () => {
    expect(remoteSlug("https://example.com/hughzadora/rill-framework")).toBeNull()
    expect(remoteSlug("not a url")).toBeNull()
  })

  test("blocks sync when origin points at a different repository", () => {
    const result = checkSyncTarget(metadata, "git@github.com:fork/rill-framework.git")
    expect(result.some((r) => !r.ok && /refusing to sync/.test(r.message))).toBe(true)
  })

  test("blocks sync when origin is unavailable", () => {
    expect(checkSyncTarget(metadata, null).some((r) => !r.ok)).toBe(true)
  })

  test("allows sync only for the metadata repository", () => {
    expect(
      checkSyncTarget(metadata, "https://github.com/hughzadora/rill-framework.git").every(
        (r) => r.ok,
      ),
    ).toBe(true)
  })

  test("reads origin through the injected git runner", () => {
    expect(readOrigin(() => ({ status: 0, stdout: "git@github.com:hughzadora/rill-framework.git\n" }))).toBe(
      "git@github.com:hughzadora/rill-framework.git",
    )
    expect(readOrigin(() => ({ status: 128, stdout: "" }))).toBeNull()
  })
})

describe("sync idempotence", () => {
  const remote = {
    description: "old description",
    homepage: "https://old.example",
    topics: ["old-topic"],
    visibility: "public",
    is_template: false,
  }

  test("writes only the fields that differ and never touches protected settings", () => {
    const calls: Array<{ args: string[]; input?: string }> = []
    const run = (args: string[], input?: string) => {
      calls.push({ args, input })
      return { status: 0, stdout: "{}", stderr: "" }
    }
    const applied = syncRemote(metadata, remote, run)
    expect(applied).toEqual(["description", "homepage", "topics"])
    const patch = calls.find((c) => c.args.includes("PATCH"))
    expect(patch?.args).toContain(`description=${metadata.writable.description}`)
    expect(patch?.args).toContain(`homepage=${metadata.writable.homepage}`)
    expect(JSON.stringify(calls)).not.toMatch(/visibility|is_template/)
    const put = calls.find((c) => c.args.includes("PUT"))
    expect(JSON.parse(put?.input ?? "{}")).toEqual({ names: metadata.writable.topics })
  })

  test("skips the PATCH when only topics differ", () => {
    const calls: string[][] = []
    const run = (args: string[]) => {
      calls.push(args)
      return { status: 0, stdout: "{}", stderr: "" }
    }
    const applied = syncRemote(
      metadata,
      {
        ...remote,
        description: metadata.writable.description,
        homepage: metadata.writable.homepage,
      },
      run,
    )
    expect(applied).toEqual(["topics"])
    expect(calls.some((c) => c.includes("PATCH"))).toBe(false)
  })

  test("writes nothing when the remote already matches", () => {
    const calls: string[][] = []
    const run = (args: string[]) => {
      calls.push(args)
      return { status: 0, stdout: "{}", stderr: "" }
    }
    const applied = syncRemote(
      metadata,
      {
        description: metadata.writable.description,
        homepage: metadata.writable.homepage,
        topics: [...metadata.writable.topics].toReversed(),
        visibility: "public",
        is_template: false,
      },
      run,
    )
    expect(applied).toEqual([])
    expect(calls).toEqual([])
  })

  test("throws when a write fails instead of claiming success", () => {
    const run = () => ({ status: 1, stdout: "", stderr: "HTTP 403" })
    expect(() => syncRemote(metadata, remote, run)).toThrow(/HTTP 403/)
  })
})
