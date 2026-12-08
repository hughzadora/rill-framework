#!/usr/bin/env bun
/**
 * Repository identity contract.
 *
 * `.github/repo-metadata.json` is the one authority for writable GitHub
 * identity (description, homepage, topics) plus the README status markers and
 * generated artwork. This script validates it offline and, only when asked,
 * compares or synchronizes the live repository.
 *
 *   bun scripts/metadata.ts --check --local   # offline contract check
 *   bun scripts/metadata.ts --check           # offline check + remote drift
 *   bun scripts/metadata.ts --sync            # write writable fields, read back
 *
 * Protected settings and server-derived statistics are read-only here. Sync
 * never writes them.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import Ajv2020 from "ajv/dist/2020";

const ROOT = resolve(import.meta.dir, "..");

export type Result = { ok: boolean; message: string };

export type ImageSpec = { path: string; width: number; height: number; max_bytes: number };

export type RepoMetadata = {
  schema_version: number;
  repository: string;
  writable: { description: string; homepage: string; topics: string[] };
  identity: { name: string; maturity: string; version_source: string };
  readme_markers: string[];
  assets?: { icon?: ImageSpec; social_preview?: ImageSpec };
  protected: { visibility: string; is_template: boolean; note: string };
  server_derived: string[];
};

export type RemoteIdentity = {
  description: string | null;
  homepage: string | null;
  topics: string[];
  visibility: string;
  is_template: boolean;
};

export function validateAgainstSchema(
  schema: object,
  data: unknown,
): { valid: boolean; errors: string[] } {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const validate = ajv.compile(schema);
  const valid = validate(data) as boolean;
  const errors = (validate.errors ?? []).map(
    (e) => `${e.instancePath || "(root)"} ${e.message}`,
  );
  return { valid, errors };
}

/** Width and height from a PNG IHDR chunk; null when the bytes are not a PNG. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || signature.some((b, i) => bytes[i] !== b)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** Version declared by a repository-relative JSON manifest's `version` field. */
export function readVersion(root: string, manifestPath: string): string | null {
  const abs = join(root, manifestPath);
  if (!existsSync(abs)) return null;
  try {
    const value = JSON.parse(readFileSync(abs, "utf8")) as { version?: unknown };
    return typeof value.version === "string" ? value.version : null;
  } catch {
    return null;
  }
}

export function substituteMarkers(
  markers: readonly string[],
  values: { name: string; maturity: string; version: string },
): string[] {
  return markers.map((marker) =>
    marker
      .replaceAll("{name}", values.name)
      .replaceAll("{maturity}", values.maturity)
      .replaceAll("{version}", values.version),
  );
}

/** README must contain every marker after substitution; status text cannot drift from metadata. */
export function checkReadmeMarkers(
  readme: string,
  metadata: RepoMetadata,
  version: string | null,
): Result[] {
  if (version === null) {
    return [
      {
        ok: false,
        message: `version_source "${metadata.identity.version_source}" has no readable version`,
      },
    ];
  }
  const expected = substituteMarkers(metadata.readme_markers, {
    name: metadata.identity.name,
    maturity: metadata.identity.maturity,
    version,
  });
  const results: Result[] = [];
  for (const marker of expected) {
    if (!readme.includes(marker)) {
      results.push({ ok: false, message: `README is missing marker "${marker}"` });
    }
  }
  if (results.length === 0) {
    results.push({ ok: true, message: `README contains ${expected.length} metadata marker(s)` });
  }
  return results;
}

/** A declared asset must exist at the exact pixel size and under the byte limit. */
export function checkAssets(
  metadata: RepoMetadata,
  read: (path: string) => Uint8Array | null,
  size: (path: string) => number | null,
): Result[] {
  const results: Result[] = [];
  const assets = metadata.assets ?? {};
  for (const [key, spec] of Object.entries(assets) as Array<[string, ImageSpec]>) {
    const bytes = read(spec.path);
    if (bytes === null) {
      results.push({ ok: false, message: `${key} asset ${spec.path} is missing` });
      continue;
    }
    const actual = pngSize(bytes);
    if (actual === null) {
      results.push({ ok: false, message: `${key} asset ${spec.path} is not a PNG` });
      continue;
    }
    if (actual.width !== spec.width || actual.height !== spec.height) {
      results.push({
        ok: false,
        message: `${key} asset ${spec.path} is ${actual.width}x${actual.height}, expected ${spec.width}x${spec.height}`,
      });
    }
    const byteLength = size(spec.path) ?? bytes.byteLength;
    if (byteLength > spec.max_bytes) {
      results.push({
        ok: false,
        message: `${key} asset ${spec.path} is ${byteLength} bytes, over ${spec.max_bytes}`,
      });
    }
  }
  if (results.length === 0) {
    const count = Object.keys(assets).length;
    results.push({
      ok: true,
      message: count === 0 ? "no assets declared" : `${count} declared asset(s) match size and byte limits`,
    });
  }
  return results;
}

/** Fields whose live value differs from the contract. Topics compare order-insensitively. */
export function compareRemote(metadata: RepoMetadata, remote: RemoteIdentity): Result[] {
  const results: Result[] = [];
  const expected = metadata.writable;
  if ((remote.description ?? "") !== expected.description) {
    results.push({
      ok: false,
      message: `description drift: remote ${JSON.stringify(remote.description)}, expected ${JSON.stringify(expected.description)}`,
    });
  }
  if ((remote.homepage ?? "") !== expected.homepage) {
    results.push({
      ok: false,
      message: `homepage drift: remote ${JSON.stringify(remote.homepage)}, expected ${JSON.stringify(expected.homepage)}`,
    });
  }
  const want = [...expected.topics].sort();
  const have = [...remote.topics].sort();
  if (want.join(",") !== have.join(",")) {
    results.push({
      ok: false,
      message: `topics drift: remote [${have.join(", ")}], expected [${want.join(", ")}]`,
    });
  }
  if (results.length === 0) {
    results.push({ ok: true, message: "remote description, homepage, and topics match the contract" });
  }
  return results;
}

/** The checkout's origin URL, or null when it has none. */
export function readOrigin(run: (args: string[]) => { status: number | null; stdout: string } = (args) =>
  spawnSync("git", args, { cwd: ROOT, encoding: "utf8" })): string | null {
  const res = run(["remote", "get-url", "origin"]);
  return res.status === 0 && res.stdout.trim() ? res.stdout.trim() : null;
}

export type GhRunner = (
  args: string[],
  input?: string,
) => { status: number | null; stdout: string; stderr: string };

function gh(args: string[], input?: string) {
  return spawnSync("gh", args, {
    cwd: ROOT,
    encoding: "utf8",
    input,
    env: process.env,
  }) as unknown as ReturnType<GhRunner>;
}

export function fetchRemote(repository: string): RemoteIdentity {
  const res = gh(["api", `repos/${repository}`]);
  if (res.status !== 0) {
    throw new Error(`gh api repos/${repository} failed: ${res.stderr.trim() || res.status}`);
  }
  const body = JSON.parse(res.stdout) as {
    description: string | null;
    homepage: string | null;
    topics?: string[];
    visibility?: string;
    is_template?: boolean;
  };
  return {
    description: body.description,
    homepage: body.homepage,
    topics: body.topics ?? [],
    visibility: body.visibility ?? "unknown",
    is_template: body.is_template ?? false,
  };
}

/** A live protected setting that differs from the contract. Sync never fixes these; it only reports them. */
export function checkProtected(metadata: RepoMetadata, remote: RemoteIdentity): Result[] {
  const results: Result[] = [];
  const want = metadata.protected;
  if (remote.visibility.toLowerCase() !== want.visibility) {
    results.push({
      ok: false,
      message: `protected drift: visibility is ${remote.visibility}, contract says ${want.visibility} (change it only in the GitHub UI, with Owner approval)`,
    });
  }
  if (remote.is_template !== want.is_template) {
    results.push({
      ok: false,
      message: `protected drift: template flag is ${remote.is_template}, contract says ${want.is_template} (change it only in the GitHub UI, with Owner approval)`,
    });
  }
  if (results.length === 0) {
    results.push({ ok: true, message: "protected visibility and template flag match the contract" });
  }
  return results;
}

/** owner/name from a git remote URL, or null when it cannot be parsed. */
export function remoteSlug(url: string): string | null {
  const match =
    /^(?:git@github\.com:|https?:\/\/github\.com\/|ssh:\/\/git@github\.com\/)([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(
      url.trim(),
    );
  return match ? `${match[1]}/${match[2]}` : null;
}

/**
 * Refuse to write when the contract names a different repository than the
 * checkout's origin: a fork or a copied starter must change `repository`
 * before sync can touch GitHub, so it can never write to the upstream.
 */
export function checkSyncTarget(
  metadata: RepoMetadata,
  originUrl: string | null,
): Result[] {
  if (originUrl === null) {
    return [
      {
        ok: false,
        message: "cannot read the checkout's origin remote; refusing to sync",
      },
    ];
  }
  const slug = remoteSlug(originUrl);
  if (slug === null) {
    return [{ ok: false, message: `origin remote ${originUrl} is not a GitHub URL; refusing to sync` }];
  }
  if (slug.toLowerCase() !== metadata.repository.toLowerCase()) {
    return [
      {
        ok: false,
        message: `refusing to sync: contract names ${metadata.repository} but origin is ${slug}. Update "repository" in .github/repo-metadata.json first.`,
      },
    ];
  }
  return [{ ok: true, message: `sync target ${slug} matches the checkout origin` }];
}

/** Write only description, homepage, and topics. Idempotent: unchanged fields are skipped. */
export function syncRemote(
  metadata: RepoMetadata,
  remote: RemoteIdentity,
  run: GhRunner = gh,
): string[] {
  const repository = metadata.repository;
  const applied: string[] = [];
  const want = metadata.writable;

  const fields: string[] = [];
  if ((remote.description ?? "") !== want.description) {
    fields.push("-f", `description=${want.description}`);
    applied.push("description");
  }
  if ((remote.homepage ?? "") !== want.homepage) {
    fields.push("-f", `homepage=${want.homepage}`);
    applied.push("homepage");
  }
  if (fields.length > 0) {
    const res = run(["api", "--method", "PATCH", `repos/${repository}`, ...fields]);
    if (res.status !== 0) {
      throw new Error(`description/homepage sync failed: ${res.stderr.trim() || res.status}`);
    }
  }

  const wantTopics = [...want.topics].sort().join(",");
  const haveTopics = [...remote.topics].sort().join(",");
  if (wantTopics !== haveTopics) {
    const res = run(
      ["api", "--method", "PUT", `repos/${repository}/topics`, "--input", "-"],
      JSON.stringify({ names: want.topics }),
    );
    if (res.status !== 0) {
      throw new Error(`topics sync failed: ${res.stderr.trim() || res.status}`);
    }
    applied.push("topics");
  }

  return applied;
}

type Cli = { check: boolean; sync: boolean; local: boolean; json: boolean };

function parseArgs(argv: string[]): Cli {
  return {
    check: argv.includes("--check"),
    sync: argv.includes("--sync"),
    local: argv.includes("--local"),
    json: argv.includes("--json"),
  };
}

export function runLocal(root: string, metadata: RepoMetadata, schema: object): Result[] {
  const results: Result[] = [];
  const validated = validateAgainstSchema(schema, metadata);
  if (!validated.valid) {
    results.push(...validated.errors.map((e) => ({ ok: false, message: `schema: ${e}` })));
    return results;
  }
  const version = readVersion(root, metadata.identity.version_source);
  const readmePath = join(root, "README.md");
  const readme = existsSync(readmePath) ? readFileSync(readmePath, "utf8") : "";
  results.push(...checkReadmeMarkers(readme, metadata, version));
  results.push(
    ...checkAssets(
      metadata,
      (p) => {
        const abs = join(root, p);
        return existsSync(abs) ? new Uint8Array(readFileSync(abs)) : null;
      },
      (p) => {
        const abs = join(root, p);
        return existsSync(abs) ? statSync(abs).size : null;
      },
    ),
  );
  return results;
}

function report(groups: Array<[string, Result[]]>): number {
  let failed = 0;
  for (const [name, results] of groups) {
    for (const r of results) {
      if (!r.ok) failed += 1;
      console.log(`${r.ok ? "ok" : "FAIL"}  ${name}: ${r.message}`);
    }
  }
  return failed;
}

function main(): void {
  const cli = parseArgs(process.argv.slice(2));
  if (!cli.check && !cli.sync) {
    console.error("usage: bun scripts/metadata.ts (--check [--local] | --sync) [--json]");
    process.exit(2);
  }

  const metadataPath = join(ROOT, ".github/repo-metadata.json");
  const schemaPath = join(ROOT, ".github/repo-metadata.schema.json");
  const metadata = JSON.parse(readFileSync(metadataPath, "utf8")) as RepoMetadata;
  const schema = JSON.parse(readFileSync(schemaPath, "utf8")) as object;

  const local = runLocal(ROOT, metadata, schema);
  const groups: Array<[string, Result[]]> = [["metadata", local]];

  if (cli.sync) {
    // Never write to GitHub when the contract, README marker, or artwork is
    // invalid, or when the checkout's origin is not the repository the
    // contract names. Both are checked before any remote call.
    const target = checkSyncTarget(metadata, readOrigin());
    groups.push(["target", target]);
    if (local.some((r) => !r.ok) || target.some((r) => !r.ok)) {
      groups.push(["sync", [{ ok: false, message: "skipped: fix the failures above before syncing" }]]);
    } else {
      const before = fetchRemote(metadata.repository);
      const drift = compareRemote(metadata, before);
      const applied = drift.every((r) => r.ok) ? [] : syncRemote(metadata, before);
      const after = applied.length > 0 ? fetchRemote(metadata.repository) : before;
      groups.push([
        "sync",
        [
          {
            ok: true,
            message: applied.length > 0 ? `wrote ${applied.join(", ")}` : "remote already matches; nothing written",
          },
          ...compareRemote(metadata, after),
          ...checkProtected(metadata, after),
          {
            ok: true,
            message: `protected settings are never written: visibility=${metadata.protected.visibility}, is_template=${metadata.protected.is_template}`,
          },
        ],
      ]);
    }
  } else if (!cli.local) {
    try {
      const remote = fetchRemote(metadata.repository);
      groups.push(["remote", compareRemote(metadata, remote)]);
      groups.push(["protected", checkProtected(metadata, remote)]);
    } catch (error) {
      groups.push(["remote", [{ ok: false, message: (error as Error).message }]]);
    }
  }

  const failed = report(groups);
  if (failed > 0) {
    console.error(`\n${failed} check(s) failed`);
    process.exit(1);
  }
  console.log("\nmetadata checks passed");
}

if (import.meta.main) main();
