import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { compareSemVer, parseSemVer } from "./version";

export type Step = { ok: boolean; message: string };

const PACKAGE_DIR = "packages/rill-compiler";
const PACKAGE_NAME = "rill-compiler";

function previousReleaseTag(root: string, version: string): string | undefined {
  const current = parseSemVer(version);
  if (!current) throw new Error(`invalid release version: ${version}`);
  return run("git", ["tag", "--merged", "HEAD", "--list", "v*", "--sort=-version:refname"], root)
    .split("\n")
    .find((tag) => {
      const previous = parseSemVer(tag.slice(1));
      return previous && compareSemVer(previous, current) < 0;
    });
}

function run(command: string, args: string[], cwd: string): string {
  return execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function downloadPublishedTarball(root: string, tag: string, dir: string): string {
  const version = tag.slice(1);
  try {
    run("gh", ["release", "download", tag, "--repo", "hughzadora/rill-framework", "--dir", dir, "--pattern", `${PACKAGE_NAME}-${version}.tgz`, "--pattern", "SHA256SUMS"], root);
  } catch (error) {
    throw new Error(`could not download published release assets for ${tag}: ${(error as Error).message}`);
  }
  const asset = join(dir, `${PACKAGE_NAME}-${version}.tgz`);
  const sums = readFileSync(join(dir, "SHA256SUMS"), "utf8");
  const expected = sums.split("\n").map((line) => /^([a-f0-9]{64})\s+\*?(.+)$/.exec(line)).find((match) => match?.[2] === basename(asset))?.[1];
  if (!expected || sha256(asset) !== expected) throw new Error(`published tarball checksum mismatch for ${tag}`);
  return asset;
}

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

function extract(tgzPath: string): string {
  const dir = mkdtempSync(join(tmpdir(), "rill-tarball-"));
  run("tar", ["-xzf", tgzPath, "-C", dir], dir);
  return join(dir, "package");
}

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

function writeConsumer(dir: string, tgzPath: string): void {
  writeFileSync(
    join(dir, "package.json"),
    `${JSON.stringify(
      {
        name: "clean-consumer",
        version: "0.0.1",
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
  writeFileSync(join(dir, "LICENSE"), "MIT License\n");
  writeFileSync(
    join(dir, "rill-compiler.json"),
    `${JSON.stringify(
      {
        schema_version: 2,
        identity: {
          name: "clean-consumer",
          tagline: "A throwaway consumer.",
          description: "Proves the released tarball renders a project with no Framework checkout.",
          repository: "example/clean-consumer",
        },
        commands: { install: ["bun install"], check: ["rill-compiler check --config rill-compiler.json"], test: ["bun test"] },
        sections: {
          features: "Rendered by the released tarball.",
          "getting-started": "Bun 1.x.",
          usage: "",
          development: "",
          "project-structure": "",
          contributing: "",
          license: { spdx: "MIT", path: "LICENSE" },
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

function runCompiler(dir: string, command: "build" | "check" = "build"): string {
  return run("bun", ["run", PACKAGE_NAME, command, "--config", "rill-compiler.json", "--root", "."], dir);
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

export function installUpgrade(tgzPath: string, root: string, previousTgz: string, previousVersion: string, expectedVersion: string): Step[] {
  const steps: Step[] = [];
  const staging = mkdtempSync(join(tmpdir(), "rill-old-"));
  const dir = mkdtempSync(join(tmpdir(), "rill-upgrade-"));
  try {
    const previousChecks = verifyTarball(previousTgz, previousVersion);
    steps.push(...previousChecks);
    const failedPreviousChecks = previousChecks.filter((step) => !step.ok);
    if (failedPreviousChecks.length) throw new Error(`published previous tarball failed verification: ${failedPreviousChecks.map((step) => step.message).join("; ")}`);
    const previousSource = run("git", ["rev-list", "-n", "1", `v${previousVersion}`], root);
    const archive = join(staging, "previous.tar");
    run("git", ["archive", "--format=tar", `--output=${archive}`, previousSource, PACKAGE_DIR], root);
    run("tar", ["-xf", archive, "-C", staging], staging);
    const oldTgz = previousTgz;
    const previousFixture = join(staging, PACKAGE_DIR, "fixtures/web");
    const currentFixture = join(root, PACKAGE_DIR, "fixtures/web");
    const config = join(dir, "rill-compiler.json");
    const previousConfig = readFileSync(join(previousFixture, "rill-compiler.json"), "utf8");
    const currentConfig = readFileSync(join(currentFixture, "rill-compiler.json"), "utf8");

    writeConsumer(dir, oldTgz);
    mkdirSync(join(dir, ".github"));
    writeFileSync(join(dir, ".github/repo-metadata.json"), readFileSync(join(previousFixture, "repo-metadata.json")));
    writeFileSync(config, previousConfig);
    run("bun", ["install"], dir);
    runCompiler(dir);
    steps.push({ ok: true, message: `consumer installed and rendered with published compiler ${previousVersion}` });

    run("bun", ["add", "-d", `file:${tgzPath}`], dir);
    const installed = JSON.parse(readFileSync(join(dir, "node_modules", PACKAGE_NAME, "package.json"), "utf8")) as { version: string };
    steps.push({ ok: installed.version === expectedVersion, message: `upgrade installed ${installed.version}; expected ${expectedVersion}` });

    if (JSON.parse(previousConfig).schema_version !== JSON.parse(currentConfig).schema_version) {
      const rejected = spawnSync("bun", ["run", PACKAGE_NAME, "build", "--config", config, "--root", dir], { cwd: dir, encoding: "utf8" });
      const schemaRejected = rejected.status === 1 && rejected.stderr.includes("\tinput-invalid\t/schema_version\t");
      steps.push({ ok: schemaRejected, message: "upgraded compiler rejects the previous input schema" });
    }

    writeFileSync(config, currentConfig);
    writeFileSync(join(dir, ".github/repo-metadata.json"), readFileSync(join(currentFixture, "repo-metadata.json")));
    rmSync(join(dir, "README.md"));
    runCompiler(dir);
    const readme = readFileSync(join(dir, "README.md"), "utf8");
    runCompiler(dir, "check");
    const project = JSON.parse(currentConfig) as { identity: { name: string } };
    steps.push({ ok: readme.includes(project.identity.name), message: "upgraded compiler rendered and checked the current consumer README" });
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

  if (command !== "verify" || (rest.length > 0 && (rest.length !== 2 || rest[0] !== "--tarball" || !rest[1]))) {
    console.error("usage: bun scripts/release/package.ts <verify [--tarball <file>]|build [--out <dir>]>");
    return 2;
  }
  const work = mkdtempSync(join(tmpdir(), "rill-pack-"));
  try {
    const tgz = rest.length ? resolve(rest[1]) : pack(root, work);
    const previous = previousReleaseTag(root, version);
    const previousVersion = previous?.slice(1);
    const candidateChecks = verifyTarball(tgz, version);
    const previousTgz = previous && !candidateChecks.some((step) => !step.ok)
      ? downloadPublishedTarball(root, previous, join(work, "previous-release"))
      : undefined;
    const steps = [...candidateChecks];
    if (!candidateChecks.some((step) => !step.ok)) {
      steps.push(...installAndUse(tgz));
      steps.push(...(previous && previousVersion && previousTgz
        ? installUpgrade(tgz, root, previousTgz, previousVersion, version)
        : [{ ok: true, message: "no previous version exists (first release); the upgrade path has nothing to prove yet" }]));
    }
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