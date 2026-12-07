# Rill Framework

Rill Framework is an upstream-first engineering method organized around spec-driven development (SDD). It defines Rill ADLC, its own agent-driven lifecycle: discovery, the SDD stages, delivery, observation, and evolution. [Rill Starter](https://github.com/hughzadora/rill-starter) is its companion TypeScript project template. Neither repository is a runtime dependency of the other. The same core tooling applies to Web and non-Web delivery; Web is optional in the target Starter baseline.

Start at [Rill's engineering philosophy](skills/rill/SKILL.md) and the [SDD stage map](skills/rill-workflow/SKILL.md#sdd-stage-map). The workflow selects the current stage and uses the actual artifacts and decisions from the previous work. Routine low-risk fixes go straight through [Quick Change](skills/rill-quick-change/SKILL.md).

[Rill Documentation](skills/rill-documentation/SKILL.md) owns the Markdown, diagrams, and contract documentation rules. [Rill Migration](skills/rill-migration/SKILL.md) handles inventory, disposition, and rollback readiness before an existing-product replacement. [Engineering standards](skills/rill/references/engineering-standards.md) and [verification tiers](skills/rill/references/verification-tiers.md) apply across the lifecycle.

## Skill discovery

The canonical tree is [`skills/`](skills/), with each native Skill at `skills/<name>/SKILL.md` and detailed references kept alongside the Skill that uses them. The distribution unit is the whole Framework, not individual Skill packages.

### Install from a marketplace

Claude Code (CLI):

```sh
claude plugin marketplace add hughzadora/rill-framework
claude plugin install rill-framework@rill-framework
```

Or, in Claude Code's plugin UI, run `/plugin install rill-framework --marketplace hughzadora/rill-framework`.

OMP:

```sh
omp plugin marketplace add hughzadora/rill-framework
omp plugin install rill-framework@rill-framework
```

To refresh and upgrade later:

```sh
claude plugin marketplace update rill-framework
claude plugin update rill-framework@rill-framework

omp plugin marketplace update rill-framework
omp plugin upgrade rill-framework@rill-framework
```

Codex CLI (not machine-verified in this environment):

```sh
codex plugin marketplace add hughzadora/rill-framework
codex plugin add rill-framework@rill-framework
codex plugin marketplace upgrade rill-framework
```

## Upstream attribution

- [Rill's philosophy](skills/rill/SKILL.md) and its [principle coverage](skills/rill/references/principles.md) adapt Lauren Tan's Poteto principles from [pstack](https://github.com/cursor/plugins/tree/main/pstack) at revision `ab87fbc2134ca71833bfb23e44ac4cb398960053`, MIT.
- [Brainstorming](skills/brainstorming/SKILL.md) is adapted from [obra/superpowers](https://github.com/obra/superpowers/blob/22f0b463e7a5e579904dd6211a520321035526f7/skills/brainstorming/SKILL.md), MIT.
- [Grilling](skills/grilling/SKILL.md) is adapted from [mattpocock/skills](https://github.com/mattpocock/skills/blob/58af1d77d729302e277e034758973e42561a63f8/skills/productivity/grilling/SKILL.md), MIT.

Both files retain their upstream license notices. See [LICENSE](LICENSE) for Rill Framework.
