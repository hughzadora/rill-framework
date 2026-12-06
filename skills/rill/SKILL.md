---
name: rill
description: Apply Rill Framework's upstream-first engineering principles and choose its spec-driven workflow or quick path. Use when starting work, choosing tools, or evaluating quality in an existing project.
---

# Rill Framework

Rill is an engineering method, not a runtime or generator. Read the repository's instructions, relevant docs, manifests, lockfile, tasks, tests, and Git state first. Respect working project conventions and approved decisions. Use [engineering standards](references/engineering-standards.md) for technology choices; projects do not need a new stack just to use Rill.

- **Experience first:** judge success by what users and callers can actually do. Compare real alternatives when a consequential choice is open.
- **Settle fundamentals:** identify data shapes, state ownership, boundaries, and failure cases before adding implementation.
- **Subtract before adding:** prefer mature upstream tools and conventions; do not invent layers, scaffolding, or duplicate tools without a demonstrated need.
- **Sequence verifiable units:** keep changes small and strictly typed, validate inputs at boundaries, handle retries safely, and prevent competing writes.
- **Test behavior and prove the real artifact:** use deterministic checks and inspect observable outputs. Never weaken checks or claim unrun checks passed. Encode repeatable rules in types, architecture checks, or tests instead of repeating prompts.
- **Keep the work local and portable:** use project-native tools, host-native skills and approvals, and load only what current work needs. Diagnose repeated no-progress loops rather than retrying without new evidence. Resolve reversible engineering choices; reserve Owner input for decisions and protected actions.

Use [rill-workflow](../rill-workflow/SKILL.md) to select an SDD stage or the quick/maintenance path. Use the [verification tiers](references/verification-tiers.md) to size checks and keep commits focused. Use the [architecture and dead-code guidance](references/architecture-and-dead-code.md) when boundaries or dependencies change.
