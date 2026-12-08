/**
 * Build and verify the release tarball, then prove a clean consumer can use it.
 *
 * The release artifact is an npm-format tarball built by `bun pm pack` from the
 * compiler package. This module does three things the workflow and the local
 * acceptance run both need:
 *
 *  1. `pack` — build the tarball into a directory and return its path.
 *  2. `verifyTarball` — read the tarball's real contents and assert the
 *     version, the entry points, and the absence of tests and fixtures.
 *  3. `installAndUse` — install the exact tarball in a throwaway consumer,
 *     generate a lockfile, run the compiler, then reinstall with
 *     `--frozen-lockfile` and run it again to prove reproducibility.
 *
 * Every step returns structured results so the caller can fail closed and
 * report what actually happened rather than assuming success.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { parseSemVer, formatSemVer } from "./version";

export type Step = { ok: boolean; message: string };

const PACKAGE_DIR = "packages/rill-compiler";
const PACKAGE_NAME = "rill-compiler";

/**
 * The version a consumer would be upgrading from: the next lower precedence.
 *
 * There is no lower release for the first one: when the derived candidate is
 * `0.0.0`, nothing was ever published before it, so the upgrade proof has no
 * real "from" version and must be skipped rather than staged.
 */
function previousReleaseVersion(version: string): string | null {
  const parsed = parseSemVer(version);
  if (!parsed) return null;
  if (parsed.patch > 0) return formatSemVer({ ...parsed, patch: parsed.patch - 1 });
  if (parsed.minor > 0) {
    const candidate = formatSemVer({ major: parsed.major, minor: parsed.minor - 1, patch: 0 });
    return candidate === "0.0.0" ? null : candidate;
  }
  if (parsed.major > 0) return formatSemVer({ major: parsed.major - 1, minor: 0, patch: 0 });
  return null;
}

function run(command: string, args: string[], cwd: string): string {
  return execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/**
 * Build the tarball into `destDir`; returns its absolute path.
 *
 * `bun pm pack` runs with the package directory as its cwd, so a relative
 * `--destination` would resolve against the package, not the caller. The
 * destination is resolved to an absolute path before it is passed, and any
 * stale tarball from a previous build is cleared so exactly one is produced.
 */
export function pack(root: string, destDir: string): string {
  const dest = resolve(destDir);
  mkdirSync(dest, { recursive: true });
  for (const name of readdirSync(dest)) {
    if (name.endsWith(".tgz")) rmSync(join(dest, name));
  }
  run("bun", ["pm", "pack", "--destination", dest], join(root, PACKAGE_DIR));
  const produced = readdirSync(dest).filter((name) => name.endsWith(".tgz"));
  if (produced.length !== 1) {
    throw new Error(`expected one tarball in ${dest}, found ${produced.length}`);
  }
  return join(dest, produced[0]);
}

export function sha256(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

/** Extract a tarball into a fresh directory and return that directory. */
function extract(tgzPath: string): string {
  const dir = mkdtempSync(join(tmpdir(), "rill-tarball-"));
  run("tar", ["-xzf", tgzPath, "-C", dir], dir);
  return join(dir, "package");
}

/**
 * Assert the tarball's real contents.
 *
 * `expectedVersion` is the version the release claims. A tarball whose
 * `package.json` disagrees is a manifest/package drift and fails here.
 */
export function verifyTarball(tgzPath: string, expectedVersion: string): Step[] {
  const steps: Step[] = [];
  const expectedName = `${PACKAGE_NAME}-${expectedVersion}.tgz`;
  steps.push({
    ok: basename(tgzPath) === expectedName,
    message:
      basename(tgzPath) === expectedName
        ? `asset name ${expectedName} matches the pinned download URL`
        : `asset is named ${basename(tgzPath)}, but consumers pin ${expectedName}`,
  });
  const dir = extract(tgzPath);
  try {
    const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as Record<string, unknown>;
    steps.push({
      ok: manifest.version === expectedVersion,
      message:
        manifest.version === expectedVersion
          ? `tarball version ${expectedVersion} matches`
          : `tarball version ${JSON.stringify(manifest.version)} differs from expected ${expectedVersion}`,
    });

    const required = [
      "bin/rill-compiler.ts",
      "bin/rill-quality.ts",
      "quality/no-cheating.yaml",
      "quality/oasdiff-empty.yaml",
      "src/index.ts",
      "src/quality/rules.ts",
      "src/quality/contracts.ts",
      "src/compile.ts",
      "src/schema/input.schema.json",
      "src/templates/readme.eta.md",
      "README.md",
    ];
    for (const path of required) {
      steps.push({ ok: existsSync(join(dir, path)), message: `tarball ${existsSync(join(dir, path)) ? "contains" : "is missing"} ${path}` });
    }

    const all = readdirSync(dir, { recursive: true }).map(String);
    const leaked = all.filter((path) => /\.test\.ts$/.test(path) || path.includes("fixtures/"));
    steps.push({
      ok: leaked.length === 0,
      message: leaked.length === 0 ? "tarball ships no tests or fixtures" : `tarball leaks ${leaked.join(", ")}`,
    });

    // The scanner and the differ are separate upstream tools: the release
    // proves they are invoked, not that they are bundled.
    const bin = (manifest.bin as Record<string, string> | undefined)?.[PACKAGE_NAME];
    steps.push({
      ok: bin !== undefined && existsSync(join(dir, bin)),
      message: bin !== undefined && existsSync(join(dir, bin)) ? `bin ${bin} resolves inside the tarball` : `bin ${JSON.stringify(bin)} does not resolve`,
    });
  } finally {
    rmSync(join(dir, ".."), { recursive: true, force: true });
  }
  return steps;
}

/**
 * Prove the released `rill-quality` bin runs from a consumer root and fails
 * closed for the shapes a bypass would need.
 *
 * Two shapes are checked without any scanner installed: a project with no
 * scannable source files, and a contract config the runner cannot fully
 * understand. Both must exit nonzero: a pass here would mean the shipped
 * checks can be satisfied by an empty or half-declared scope.
 */
function runQualityInConsumer(dir: string, args: string[]): Step[] {
  const steps: Step[] = [];
  const empty = mkdtempSync(join(tmpdir(), "rill-quality-empty-"));
  try {
    writeFileSync(join(empty, "readme.md"), "no source files here\n");
    const noFiles = spawnSync(process.execPath, [join(dir, "node_modules", PACKAGE_NAME, "bin", "rill-quality.ts"), "rules", "--root", empty, ...args], { encoding: "utf8" });
    steps.push({
      ok: noFiles.status === 1,
      message: noFiles.status === 1 ? "released rill-quality rules fails closed on a project with no source files" : `released rill-quality rules exited ${noFiles.status} on an empty project`,
    });
  } catch (error) {
    steps.push({ ok: false, message: `could not run the released rill-quality bin: ${(error as Error).message}` });
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }

  const bad = mkdtempSync(join(tmpdir(), "rill-quality-bad-config-"));
  try {
    writeFileSync(join(bad, "contracts.json"), `${JSON.stringify({ schema_version: 1 }, null, 2)}\n`);
    const badConfig = spawnSync(process.execPath, [join(dir, "node_modules", PACKAGE_NAME, "bin", "rill-quality.ts"), "contracts", "--config", join(bad, "contracts.json"), "--root", bad], { encoding: "utf8" });
    steps.push({
      ok: badConfig.status === 1,
      message: badConfig.status === 1 ? "released rill-quality contracts fails closed on a config with no declared boundary" : `released rill-quality contracts exited ${badConfig.status} on an incomplete config`,
    });
  } catch (error) {
    steps.push({ ok: false, message: `could not run the released rill-quality bin: ${(error as Error).message}` });
  } finally {
    rmSync(bad, { recursive: true, force: true });
  }

  const usage = spawnSync(process.execPath, [join(dir, "node_modules", PACKAGE_NAME, "bin", "rill-quality.ts")], { encoding: "utf8" });
  steps.push({
    ok: usage.status === 2,
    message: usage.status === 2 ? "released rill-quality reports a usage error without a subcommand" : `released rill-quality exited ${usage.status} without a subcommand, expected 2`,
  });
  return steps;
}

/** A minimal consumer project the compiler can render without a Framework checkout. */
function writeConsumer(dir: string, tgzPath: string): void {
  writeFileSync(
    join(dir, "package.json"),
    `${JSON.stringify(
      {
        name: "clean-consumer",
        private: true,
        type: "module",
        devDependencies: { [PACKAGE_NAME]: `file:${tgzPath}` },
      },
      null,
      2,
    )}\n`,
  );
  writeFileSync(
    join(dir, "plugin.json"),
    `${JSON.stringify({ name: "clean-consumer", version: "0.0.1" }, null, 2)}\n`,
  );
  writeFileSync(
    join(dir, ".github-repo-metadata.json"),
    `${JSON.stringify({ identity: { maturity: "experimental" }, readme_markers: [] }, null, 2)}\n`,
  );
  writeFileSync(
    join(dir, "rill-compiler.json"),
    `${JSON.stringify(
      {
        schema_version: 1,
        identity: {
          name: "clean-consumer",
          tagline: "A throwaway consumer.",
          description: "Proves the released tarball renders a project with no Framework checkout.",
          repository: "example/clean-consumer",
        },
        kind: "library",
        commands: { install: ["bun install"], check: ["rill-compiler check --config rill-compiler.json"], test: ["bun test"] },
        sections: {
          order: ["about", "getting-started"],
          about: { enabled: true, content: "Rendered by the released tarball." },
          "getting-started": { enabled: true, prerequisites: "Bun 1.x." },
          usage: { enabled: false, content: "" },
          license: { enabled: false, spdx: "MIT", path: "LICENSE" },
        },
        references: {
          "repo-metadata": ".github-repo-metadata.json",
          "package-manifest": "plugin.json",
          "version-source": "plugin.json",
          outputs: [{ path: "README.md", template: "readme" }],
        },
      },
      null,
      2,
    )}\n`,
  );
}

function runCompiler(dir: string): string {
  return run("bun", ["run", PACKAGE_NAME, "build", "--config", "rill-compiler.json", "--root", "."], dir);
}

/**
 * Install the exact tarball in a clean consumer, generate a lockfile, render,
 * then reinstall with `--frozen-lockfile` and render again.
 *
 * The second render must reproduce the first byte for byte, and the frozen
 * reinstall must succeed: together they prove the pinned tarball is complete
 * and reproducible. Nothing here touches the network for the compiler itself;
 * `bun install` fetches only the tarball's declared dependencies.
 */
export function installAndUse(tgzPath: string): Step[] {
  const steps: Step[] = [];
  const dir = mkdtempSync(join(tmpdir(), "rill-consumer-"));
  try {
    writeConsumer(dir, tgzPath);
    try {
      run("bun", ["install"], dir);
      steps.push({ ok: true, message: "clean consumer installed the tarball and wrote a lockfile" });
    } catch (error) {
      steps.push({ ok: false, message: `clean consumer install failed: ${(error as Error).message}` });
      return steps;
    }

    try {
      runCompiler(dir);
      const first = readFileSync(join(dir, "README.md"), "utf8");
      steps.push({ ok: first.includes("clean-consumer"), message: "released tarball rendered the consumer README" });
      rmSync(join(dir, "README.md"));

      run("bun", ["install", "--frozen-lockfile"], dir);
      steps.push({ ok: true, message: "frozen-lockfile reinstall succeeded" });

      runCompiler(dir);
      const second = readFileSync(join(dir, "README.md"), "utf8");
      steps.push({
        ok: second === first,
        message: second === first ? "frozen reinstall reproduced the render byte for byte" : "frozen reinstall produced a different render",
      });

      steps.push(...runQualityInConsumer(dir, []));
    } catch (error) {
      steps.push({ ok: false, message: `released tarball failed in the clean consumer: ${(error as Error).message}` });
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return steps;
}

/**
 * Prove an explicit upgrade: install a previous version's tarball, then
 * upgrade to the release tarball and re-render.
 *
 * The previous tarball is built from the same source with its version rewritten
 * to `previousVersion`; that is a faithful stand-in for the prior release when
 * proving that `bun add` moves a consumer forward and the compiler still works
 * without any consumer migration. It is not a claim that this exact artifact
 * was ever released.
 *
 * `expectedVersion` is read from the release tarball itself, so the assertion
 * is that the consumer landed on exactly the version being released — not
 * merely on something other than the previous one.
 */
export function installUpgrade(tgzPath: string, root: string, previousVersion: string): Step[] {
  const steps: Step[] = [];
  const staging = mkdtempSync(join(tmpdir(), "rill-old-"));
  const dir = mkdtempSync(join(tmpdir(), "rill-upgrade-"));
  try {
    const releaseDir = extract(tgzPath);
    const expectedVersion = (
      JSON.parse(readFileSync(join(releaseDir, "package.json"), "utf8")) as { version: string }
    ).version;
    rmSync(join(releaseDir, ".."), { recursive: true, force: true });

    cpSync(join(root, PACKAGE_DIR), join(staging, PACKAGE_DIR), { recursive: true });
    const oldManifestPath = join(staging, PACKAGE_DIR, "package.json");
    const oldManifest = JSON.parse(readFileSync(oldManifestPath, "utf8")) as Record<string, unknown>;
    oldManifest.version = previousVersion;
    writeFileSync(oldManifestPath, `${JSON.stringify(oldManifest, null, 2)}\n`);
    const oldTgz = pack(staging, join(staging, "out"));

    writeConsumer(dir, oldTgz);
    run("bun", ["install"], dir);
    runCompiler(dir);
    steps.push({ ok: true, message: `consumer installed previous version ${previousVersion} and rendered` });

    run("bun", ["add", "-d", `file:${tgzPath}`], dir);
    const installed = JSON.parse(readFileSync(join(dir, "node_modules", PACKAGE_NAME, "package.json"), "utf8")) as { version: string };
    steps.push({
      ok: installed.version === expectedVersion,
      message:
        installed.version === expectedVersion
          ? `upgrade moved the consumer to the released version ${expectedVersion}`
          : `upgrade installed ${installed.version}, expected the released ${expectedVersion}`,
    });

    rmSync(join(dir, "README.md"));
    runCompiler(dir);
    steps.push({ ok: true, message: "upgraded consumer rendered with no config change" });
  } catch (error) {
    steps.push({ ok: false, message: `upgrade path failed: ${(error as Error).message}` });
  } finally {
    rmSync(staging, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
  return steps;
}

function main(): number {
  const [command, ...rest] = process.argv.slice(2);
  const root = join(import.meta.dir, "../..");
  const version = (JSON.parse(readFileSync(join(root, "plugin.json"), "utf8")) as { version: string }).version;

  if (command === "build") {
    const outIndex = rest.indexOf("--out");
    const out = outIndex !== -1 && rest[outIndex + 1] ? resolve(rest[outIndex + 1]) : join(root, "dist");
    const tgz = pack(root, out);
    const asset = basename(tgz);
    const checksum = sha256(tgz);
    writeFileSync(join(out, "SHA256SUMS"), `${checksum}  ${asset}\n`);
    const commit = run("git", ["rev-parse", "HEAD"], root);
    const provenance = {
      repository: run("git", ["config", "--get", "remote.origin.url"], root),
      commit,
      tag: `v${version}`,
      version,
      asset,
      sha256: checksum,
    };
    writeFileSync(join(out, "provenance.json"), `${JSON.stringify(provenance, null, 2)}\n`);
    console.log(JSON.stringify({ tarball: tgz, sha256: checksum, version, commit }, null, 2));
    return 0;
  }

  if (command !== "verify") {
    console.error("usage: bun scripts/release/package.ts <verify|build [--out <dir>]>");
    return 2;
  }
  const work = mkdtempSync(join(tmpdir(), "rill-pack-"));
  try {
    const tgz = pack(root, work);
    const previous = previousReleaseVersion(version);
    const steps = [
      ...verifyTarball(tgz, version),
      ...installAndUse(tgz),
      ...(previous
        ? installUpgrade(tgz, root, previous)
        : [{ ok: true, message: "no previous version exists (first release); the upgrade path has nothing to prove yet" }]),
    ];
    let failed = 0;
    for (const step of steps) {
      if (!step.ok) failed += 1;
      console.log(`${step.ok ? "ok" : "FAIL"}  ${step.message}`);
    }
    console.log(`\nsha256 ${sha256(tgz)}  ${tgz}`);
    if (failed > 0) {
      console.error(`\n${failed} release check(s) failed`);
      return 1;
    }
    return 0;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (import.meta.main) process.exit(main());