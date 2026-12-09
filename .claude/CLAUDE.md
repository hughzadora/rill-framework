# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository. It lives in `.claude/` rather than the repository root because the root is the plugin directory: `claude plugin validate . --strict` fails on a root `CLAUDE.md` (it is not loaded as plugin context), while Claude Code loads `.claude/CLAUDE.md` as project guidance.

## Repository role

Rill Framework is a spec-driven engineering method plus a host-native skill bundle. It is not a runtime, orchestration engine, package registry, or hosted service. The distributable is the whole `skills/` bundle and the `rill-compiler` package; `plugin.json` at the root is the version authority for both.

Work on this repository follows Rill's own method. Start with the installed `rill` / `rill-workflow` skills; route a single obvious low-risk fix through `rill-quick-change`. Use the existing native GitHub issue as the durable record and the first incomplete applicable stage as the entry point. Do not treat a checklist or a skill invocation as a completed gate.

## Commands

Run from the repository root unless stated otherwise.

```sh
bun install --frozen-lockfile
bun run check                  # manifests, links, schemas, fixtures, generated docs, rules
bun test                       # all tests (Bun test runner)
bun test scripts/check.test.ts # one test file
bun test -t "heading anchors"  # one named test group
```

`bun run check` is the aggregate repository gate. Its components are available separately:

```sh
bun run check:metadata                       # metadata contract + live GitHub drift
bun run check:metadata --local               # offline metadata contract only
bun run check:contracts --check --openapi-previous <prev> --openapi-current <curr>
bun run check:rules                          # pinned Semgrep anti-bypass scan
bun run check:rules:fixtures                 # prove each rule's true/false positives
bun scripts/contracts.ts --check --cli-previous a.json --cli-current b.json
bun scripts/contracts.ts --check --sdk-previous a.json --sdk-current b.json
bun scripts/readme.ts --check                # generated README drift (also in check)
```

Generated documents are inputs, not edit targets:

```sh
bun run readme:build         # regenerate root README.md from rill-compiler.json
bun run readme:build:package # regenerate packages/rill-compiler/README.md
```

Compiler and plugin validation:

```sh
cd packages/rill-compiler && bun test
bun packages/rill-compiler/bin/rill-compiler.ts check --config rill-compiler.json --root .
bun packages/rill-compiler/bin/rill-compiler.ts build --config rill-compiler.json --root .
claude plugin validate . --strict
```

Behavioral evals run real agent sessions and cost real model usage; they are deliberate, not part of `bun run check`:

```sh
bun evals/runner/run.ts --scenario quick-change-typo
bun evals/runner/run.ts --repeats 3 --model group/smart
bun evals/runner/report.ts evals/results/baseline-2026-12-09.json
```

`evals/README.md` documents the sandbox requirement (`bwrap`), arms, assertions, and the stored baseline. A run that breaks the arm contract or contamination boundary is invalid, never a pass.

Release commands are read-only until explicitly applied, and release/publish actions require the applicable authorization:

```sh
bun run release:plan    # prints the decided action as JSON; read-only
bun run release:verify  # builds and verifies the exact tarball in a consumer
bun run release:build   # tarball build
```

Mutation and property checks are already wired as tests: `stryker.conf.json` targets `scripts/release/plan.ts` and `version.ts`; `evals/properties/` uses `fast-check` paired with deliberate defects.

## Architecture and authority

The system is organized around single authorities with derived consumers. `bun run check` is what detects drift; fixing a consumer instead of its authority usually creates a new failure.

| Authority | Drives | Guard |
| --- | --- | --- |
| `plugin.json` | plugin/compiler version, `.claude-plugin/plugin.json`, both marketplaces, releases | `scripts/check.ts` |
| `skills/*/SKILL.md` | host behavior, routing fixtures, stage handoffs | plugin validation, `scripts/check.ts` |
| `skills/rill/SKILL.md` + `skills/rill/references/principles.md` | philosophy and ADLC used by every stage | link and coverage checks |
| `.github/repo-metadata.json` | GitHub identity, README status line, generated artwork | `scripts/metadata.ts` |
| `rill-compiler.json` / `packages/rill-compiler/rill-compiler.json` | generated READMEs | compiler drift check |
| `evals/workflow-routing.json`, `evals/scenarios.json` | routing fixtures and executable eval scenarios | schema and scenario checks |
| `skills/rill-heritage/references/register.json` | upstream lineage, licenses, pinned revisions | schema and dependency cross-check |
| `packages/rill-compiler/quality/no-cheating.yaml` | anti-bypass rules | `scripts/rules.ts` and fixture qualification |

The lifecycle lives in `skills/`: `rill` owns the philosophy and ADLC, `rill-workflow` routes work into the first incomplete stage, and the stage skills `rill-specify` → `rill-deliver` own entry criteria, artifacts, and handoffs. `Observe` records real evidence; `Evolve` re-enters at the right stage. Required human gates (Owner-approved blueprint, actual HTML for material UI, real inspection of the running artifact) must stay pending until answered; agent autonomy does not substitute for them.

## Code structure

- `scripts/check.ts` is the repository checker and also exports reusable helpers (e.g. link extraction, heading slugs, contract checks). `scripts/check.test.ts` proves the checks fail on their targeted defects.
- `scripts/metadata.ts`, `scripts/contracts.ts`, and `scripts/rules.ts` are thin repository bindings around logic that also ships in the compiler package.
- `scripts/release/` contains the release's pure decisions: `version.ts` implements SemVer policy, `plan.ts` derives the next action from observable state, `manifests.ts` writes canonical version mirrors, and `package.ts` builds/verifies the npm-format tarball. The GitHub workflow is the shell around these decisions.
- `packages/rill-compiler/` is the shipped tool. `src/validate.ts` rejects invalid input before rendering; `src/facts.ts` reads canonical facts; `src/compile.ts` renders Eta templates deterministically; `src/badges.ts` derives URLs from validated declarations; `src/index.ts` exposes `compile`, `check`, `writeOutputs`, and `verifyRepositoryMatch`. `bin/rill-compiler.ts` and `bin/rill-quality.ts` are the two installed CLIs.
- `skills/rill-heritage/` maintains the upstream register; changing a dependency, tool, standard, or adapted idea normally requires a same-change register update, with license and revision preserved.

## Repository-specific invariants

- Generated files: edit `rill-compiler.json`, then rebuild. A hand edit to `README.md` or `packages/rill-compiler/README.md` fails drift.
- One version: `plugin.json` is authoritative. A version change must refresh every mirror and `bun.lock` before checks pass.
- Releases are immutable GitHub Release assets (npm-format tarball, checksums, provenance), not npm publication. Version allocation depends on what a commit actually changes in released content; see `scripts/release/version.ts`.
- The quality gate fails closed: a missing or wrong-version Semgrep/oasdiff is a failure, never a pass. Rule changes need a true-positive fixture and a legitimate negative that stays clean.
- Semgrep is pinned by `SEMGREP_VERSION` in `packages/rill-compiler/src/quality/rules.ts`; CI reads that source rather than duplicating the number.
- CI verifies on the pinned Bun in `env.BUN_VERSION` (currently 1.4.5) and the pinned Semgrep from `packages/rill-compiler/src/quality/rules.ts`. One toolchain, one run: a new version that cannot pass is fixed, not avoided by pinning an older one. The CodeQL workflow scans PRs and main. Local `bun run check` and `bun test` are the fast gate, not a substitute for required human or remote evidence.
