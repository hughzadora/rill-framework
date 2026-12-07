# Rill Framework

**A spec-driven engineering method and a set of host-native skills for building and evolving software with agents.**

Rill turns an agent into a disciplined engineer: it finds the real problem, settles the design, builds the smallest correct change, proves it on the real artifact, and delivers through native GitHub issues and pull requests. It is a method and a skills bundle, not a runtime, generator, orchestration engine, or project management service.

**Status:** Experimental, version 0.1.0.

Use Rill when you want the same engineering floor on every project, large or small: correct behavior, honest failure paths, security at real trust boundaries, genuine verification, coherent design, complete documentation, canonical contracts, and traceable upstream heritage. Implementation depth scales with complexity; the floor does not.

## Install

Rill ships as one plugin bundle. Install the whole bundle; do not install individual skills.

Claude Code:

```sh
claude plugin marketplace add hughzadora/rill-framework
claude plugin install rill-framework@rill-framework
```

OMP:

```sh
omp plugin marketplace add hughzadora/rill-framework
omp plugin install rill-framework@rill-framework
```

Update later:

```sh
claude plugin marketplace update rill-framework
claude plugin update rill-framework@rill-framework

omp plugin marketplace update rill-framework
omp plugin upgrade rill-framework@rill-framework
```

These are the hosts' own plugin commands. The repository's manifests validate with `claude plugin validate . --strict`; the Claude Code install flow is documented in that CLI's help, and the OMP flow was exercised against an isolated marketplace fixture. The repository also ships a Codex-format catalog at [`.agents/plugins/marketplace.json`](.agents/plugins/marketplace.json); its host CLI flow was not verified here, so follow the host's own documentation for it.

Rill has no daemon, account, configuration file, or network service of its own. It uses the host's native skills, approvals, and GitHub operations.

## Start work

Invoke `rill` when you want the philosophy and a routing decision, or call a stage directly when you already know where the work belongs.

| You want to… | Start with |
| --- | --- |
| Settle a substantial change | [`rill-workflow`](skills/rill-workflow/SKILL.md), then [`rill-specify`](skills/rill-specify/SKILL.md) |
| Build an approved design | [`rill-implement`](skills/rill-implement/SKILL.md) |
| Fix one obvious thing | [`rill-quick-change`](skills/rill-quick-change/SKILL.md) |
| Replace an existing product | [`rill-migration`](skills/rill-migration/SKILL.md) |
| Deliver, version, or audit a repository page | [`rill-deliver`](skills/rill-deliver/SKILL.md) |
| Record upstream lineage | [`rill-heritage`](skills/rill-heritage/SKILL.md) |

Each stage skill reads the existing issue, the recorded evidence, and the repository state before acting, then records its artifact and hands off to the next skill.

## How it works

Rill ADLC is Rill's own agent-driven software-development lifecycle:

![Rill ADLC: Discovery, Specify, Plan, Tasks, Implement, Validate, Deliver, Observe, and Evolve, with the six spec-driven development stages bracketed](assets/adlc.png)

- **Discovery** finds the problem, users, evidence, and existing decisions, and routes the work: quick change, maintenance, migration, or the full SDD path.
- **Specify → Deliver** are the spec-driven development stages. Each has an entry criterion, an exit artifact, and a recorded handoff in the native issue.
- **Observe** records actual use, failures, recovery, and measurements as evidence. **Evolve** re-enters the lifecycle at the first incomplete applicable stage.

The lifecycle is resumable from recorded evidence. Human gates are real: Owner approval of a product blueprint, Owner approval of actual HTML for material UI, and real inspection of the running artifact pause the run until the Owner responds. Everything reversible proceeds without asking. No stage is complete because a checklist or a skill was invoked; it is complete when its artifact and evidence exist.

## The philosophy

The [shared philosophy](skills/rill/SKILL.md) adapts Lauren Tan's Poteto principles into one list that every Rill-driven project follows. Each principle names its trigger and what it changes in practice. The [principle coverage and provenance](skills/rill/references/principles.md) table maps every principle to the reviewed upstream revision.

Rill adds exactly three extensions:

1. **Craft is quality.** Naming, structure, spacing, typography, error copy, diagrams, and commit messages are part of the product, not decoration added after correctness.
2. **Project stewardship and upstream lineage.** Record what you adopt, adapt, or only take inspiration from; keep licenses, authorship, and notices accurate; prefer maintained upstream tools.
3. **Invariant quality floor, depth scaled to complexity.** Complexity changes how much implementation, documentation, and verification depth is needed, never whether the floor applies.

## Skills

The distribution unit is the whole bundle. The canonical tree is [`skills/`](skills/), with each Skill at `skills/<name>/SKILL.md` and detailed references kept beside the Skill that uses them.

| Skill | Purpose |
| --- | --- |
| [`rill`](skills/rill/SKILL.md) | The philosophy, Rill ADLC, and the routing decision |
| [`rill-workflow`](skills/rill-workflow/SKILL.md) | Stage map, entry paths, record/invoke/resume |
| [`rill-specify`](skills/rill-specify/SKILL.md) | Intent, scope, acceptance, product blueprint |
| [`rill-plan`](skills/rill-plan/SKILL.md) | Feasibility, contracts, approved HTML design |
| [`rill-tasks`](skills/rill-tasks/SKILL.md) | Native issues, branches, PRs, metadata |
| [`rill-implement`](skills/rill-implement/SKILL.md) | First working slice, behavior tests |
| [`rill-validate`](skills/rill-validate/SKILL.md) | Integration and user testing, cleanup, second verification |
| [`rill-deliver`](skills/rill-deliver/SKILL.md) | Pull request, versioning, repository portal |
| [`rill-documentation`](skills/rill-documentation/SKILL.md) | One Markdown system, index, archive, diagrams |
| [`rill-migration`](skills/rill-migration/SKILL.md) | Inventory, dispositions, rollback readiness |
| [`rill-quick-change`](skills/rill-quick-change/SKILL.md) | One obvious low-risk change |
| [`rill-heritage`](skills/rill-heritage/SKILL.md) | Upstream lineage and attribution register |
| [`brainstorming`](skills/brainstorming/SKILL.md) | Structured design discussion |
| [`grilling`](skills/grilling/SKILL.md) | Stress-test a decision |

Cross-cutting method lives in references: [engineering standards](skills/rill/references/engineering-standards.md), [verification tiers](skills/rill/references/verification-tiers.md), [contracts and canonical sources](skills/rill/references/contracts.md), and [architecture and dead-code guidance](skills/rill/references/architecture-and-dead-code.md).

## Canonical sources

Each fact has one authority. Other files either derive from it or are checked against it by `bun run check`.

| Artifact | Kind | Authority | Consumers | Change impact | Validation |
| --- | --- | --- | --- | --- | --- |
| `plugin.json` | Contract | The plugin's name, version, description, author, license, and repository | `.claude-plugin/plugin.json`, both marketplace files, install and upgrade commands | Mirrors must repeat every shared field; a catalog entry must match the plugin name and, where its format carries one, the description | `scripts/check.ts` manifest consistency |
| `skills/*/SKILL.md` | Contract | Each skill's behavior and frontmatter | Plugin validation, skill invocation, routing fixtures | A behavior change invalidates the stage skills that link it and any routing fixture | `claude plugin validate --strict` and `scripts/check.ts` skill checks |
| `skills/rill/SKILL.md` | Contract | The shared philosophy, its three extensions, and Rill ADLC | Every stage skill, `skills/rill/references/principles.md`, the README | A principle change must update the coverage row and the stages that cite it | `scripts/check.ts` links and coverage count |
| `evals/workflow-routing.json` | Evidence | Routing fixtures | Manual and future automated routing review | A new stage rule needs a fixture; an id must stay unique | `evals/workflow-routing.schema.json` via `scripts/check.ts` |
| `skills/rill/references/*.md` | Contract | Reference method for contracts, standards, verification, architecture, and provenance | The stage skills that link them | A method change invalidates the stages that link it | `scripts/check.ts` links |
| `skills/rill-heritage/references/register.json` | Evidence | The project's upstream lineage | `skills/rill-heritage/SKILL.md`, README attribution, consumers of the register | A new, dropped, or changed dependency, tool, standard, or idea needs an entry; the pinned revision must match the README pin and the coverage rows | `register.schema.json` and the dependency cross-check in `scripts/check.ts` |
| `.github/repo-metadata.json` | Contract | Writable GitHub identity: description, homepage, topics, README status markers, and declared artwork | README status line, repository metadata sync, generated icon and Social Preview | A description, topic, maturity, or version change must be made here first, then synchronized and read back | `.github/repo-metadata.schema.json` via `bun run check`; `bun run check:metadata` for remote drift |
| `scripts/rules/no-cheating.yaml` | Contract | Deterministic anti-bypass rules: swallowed errors, fake success, weakened tests, type bypasses, inline suppressions, hardcoded home paths, floating promises, hand-edited generated files | `scripts/rules.ts` and the `bun run check` gate | A new predictable bypass needs a rule plus a true-positive fixture and a legitimate negative that must stay clean | `scripts/rules.test.ts` and `bun run check:rules:fixtures` |

A change to an authority must update or invalidate its consumers in the same change; `bun run check` fails on a manifest that has drifted and on a link or fixture that no longer resolves.

## Repository identity

[`.github/repo-metadata.json`](.github/repo-metadata.json) is the one authority for the repository's writable GitHub identity. It separates three kinds of field:

- **Writable:** description, homepage, and topics. An authorized `bun run check:metadata --sync` writes only these, then reads the repository back and verifies the result. It is idempotent: when the remote already matches, nothing is written.
- **Server-derived:** stars, forks, watchers, open issues, and the last push. These are read for context and never written.
- **Protected:** visibility, the template flag, branch protection, and security settings. Sync never touches them; they change only through an explicit Owner decision in the GitHub UI.

`bun run check:metadata` validates the file offline and compares the live repository; `bun run check:metadata --local` performs the offline half without network access. The README status line and every declared image are checked against this file.

GitHub has no documented CLI or public API for uploading a Social Preview. The generated [`social-preview.png`](.github/social-preview.png) is therefore uploaded manually in **Settings → Social preview → Edit**; the upload is recorded as a manual step rather than automated through a private API.

## Development

Rill Framework is a skills repository with no application build. Requirements: [Bun](https://bun.sh), [Semgrep Community Edition](https://semgrep.dev) for the anti-bypass rules, and the Claude Code CLI for strict plugin validation. Install Semgrep with `uv tool install semgrep` or the platform's package manager.

```sh
git clone https://github.com/hughzadora/rill-framework
cd rill-framework
bun install
bun run check
bun test
claude plugin validate . --strict
```

- `bun run check` validates manifests, catalogs, eval fixtures, skill frontmatter, relative links and anchors, principle coverage, the source-of-truth map, the heritage register, the repository metadata contract, and the anti-bypass rules.
- `bun run check:rules` scans the repository with the pinned Semgrep rules; `bun run check:rules:fixtures` proves each rule fires on its true positive and stays quiet on its legitimate negative. A missing scanner fails the gate rather than passing it.
- `bun run check:contracts` compares an OpenAPI, CLI, or SDK contract against a previous version and fails on breaking changes; it takes the boundary and paths as arguments.
- `bun run check:metadata` validates the repository identity contract and compares the live repository; `--local` skips the network half.
- `cd packages/rill-compiler && bun test` runs the compiler package's behavioral tests: distinct projects render distinct output, drift is detected with a line number, invalid input never renders, and writes refuse undeclared or escaping paths.
- `packages/rill-compiler` exposes `rill-compiler build|check --config <input.json>` with the same guards; the package's `src/schema/input.schema.json` is the contract.
- `bun test` runs the repository checker's unit tests, including the negative cases that prove each check fails on the defect it targets.
- `claude plugin validate . --strict` validates the plugin bundle as a host would.

Follow the repository's own method when changing it: open or reuse an issue, work on a focused branch, run the checks above, and deliver through a pull request that states the commands and results.

## Troubleshooting and recovery

- **A skill does not appear after install.** Re-run the marketplace update and the plugin update commands in [Install](#install), then restart the host so it reloads the bundle.
- **`bun run check` fails on a link.** The message names the file and the missing target or anchor. Fix the link or the heading; do not weaken the check.
- **`bun run check` fails on manifests.** The canonical `plugin.json` is the authority. Copy the drifted field from it into the mirror or catalog, or change the canonical file first if the value itself is wrong.
- **`bun run check:metadata` reports drift.** Either run the authorized `--sync` to apply the contract, or change `.github/repo-metadata.json` when the contract is what is out of date. Do not edit the remote by hand.
- **A stage run stops at a human gate.** The issue records the exact pending action. Resume from the first incomplete step on the still-valid candidate once the Owner responds; do not start a second writer.
- **The host lacks a capability** such as `gh` or a browser. The skill reports the gap. Install the host's own tool or continue the independent work; Rill does not install a substitute.

## Support and license

- Report bugs and propose changes through [issues](https://github.com/hughzadora/rill-framework/issues).
- Report vulnerabilities privately through [GitHub Security Advisories](https://github.com/hughzadora/rill-framework/security/advisories/new). Do not post vulnerability details in a public issue.
- Rill Framework is [MIT licensed](LICENSE).

[Rill Starter](https://github.com/hughzadora/rill-starter) is the companion TypeScript project template. Neither repository is a runtime dependency of the other; a project created from the starter owns its own lifecycle.

## Upstream attribution

- [Rill's philosophy](skills/rill/SKILL.md) and its [principle coverage](skills/rill/references/principles.md) adapt Lauren Tan's Poteto principles from [pstack](https://github.com/cursor/plugins/tree/main/pstack) at revision `ab87fbc2134ca71833bfb23e44ac4cb398960053`, MIT.
- [Brainstorming](skills/brainstorming/SKILL.md) is adapted from [obra/superpowers](https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/brainstorming/SKILL.md), MIT.
- [Grilling](skills/grilling/SKILL.md) is adapted from [mattpocock/skills](https://github.com/mattpocock/skills/blob/58af1d77d729302e277e034758973e42561a63f8/skills/productivity/grilling/SKILL.md), MIT.

Both adapted files retain their upstream license notices. The durable record of these and other sources, including licenses, revisions, and integration points, is the [heritage register](skills/rill-heritage/references/register.json).
