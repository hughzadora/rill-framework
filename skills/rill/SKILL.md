---
name: rill
description: Apply Rill Framework's foundational engineering philosophy, its Poteto-derived principles, and Rill ADLC, then choose the spec-driven workflow or quick path. Use when starting work, choosing tools, or evaluating quality in an existing project.
---

# Rill Framework

Rill is an engineering method, not a runtime, generator, or orchestration engine. It adapts Lauren Tan's Poteto principles into one philosophy that every Rill-driven project follows, from a one-line fix to a multi-stage delivery. Read the repository's instructions, relevant docs, manifests, lockfile, tasks, tests, and Git state first. Respect working project conventions and approved decisions. Use [engineering standards](references/engineering-standards.md) for technology choices; projects do not need a new stack just to use Rill.

This file owns the philosophy. [Principle coverage and provenance](references/principles.md) owns traceability to the reviewed upstream revision, the per-principle application map, and the full conflict reconciliation. [Rill ADLC](#rill-adlc) below names the lifecycle; [rill-workflow](../rill-workflow/SKILL.md) owns stage routing.

## Rill ADLC

Rill ADLC is Rill's own agent-driven software-development lifecycle. It is not a universal standard, a certification, or a claim about how other teams must work.

```text
Discovery → Specify → Plan → Tasks → Implement → Validate → Deliver → Observe → Evolve
```

- **Discovery** finds the problem, users, evidence, and existing decisions, and routes the work: quick change, maintenance, migration, or the full SDD path.
- **Specify, Plan, Tasks, Implement, Validate, Deliver** are the existing SDD stages. Each keeps its own entry criteria, handoff artifact, and human or evidence gate.
- **Observe** is delivery feedback: actual use, failures, recovery, and measurements. It produces evidence, not new requirements.
- **Evolve** turns that evidence into maintenance, a quick change, or a new discovery. It re-enters the lifecycle at the first incomplete applicable stage.

The lifecycle is evidence-driven and resumable. A stage is complete only when its exit artifact exists and its gate is recorded. Native GitHub issues, branches, and PRs carry durable state; no second tracker or engine is created.

## The philosophy

Each principle below names its trigger and what it changes in practice. Apply the ones the current work triggers; do not recite the whole list.

### Core

- **Laziness protocol.** Trigger: refactoring, sizing a diff, or adding abstractions. Consolidate repeated decisions behind one source of truth, make the smallest change that solves the problem, and prefer deletion to boilerplate.
- **Foundational thinking.** Trigger: before writing logic. Fix core types, data structures, and access patterns first; land the scaffold every later phase needs; isolate any state another actor can change concurrently.
- **Redesign from first principles.** Trigger: integrating a requirement into an existing design. Ask what you would build if the requirement had been foundational, propagate through types, docs, examples, and rationale, then deliver incrementally.
- **Attack the premise.** Trigger: two or more fixes sharing one premise have failed the same gate. Write the premise down, test it directly, and change what puts one part on the losing side instead of adding cleanup.
- **Subtract before you add.** Trigger: sequencing an addition, refactor, or rewrite. Remove dead code, redundant validators, and stub references first; design for observed usage, not speculative cases.
- **Minimize reader load.** Trigger: code that is hard to trace. Collapse one-caller wrappers, shrink mutable scope, name an invariant once at the boundary. A new reader should answer "where does this come from and what can change it" in under 30 seconds.
- **Outcome-oriented execution.** Trigger: planned rewrites and migrations with phase boundaries. Converge on the target architecture, do not preserve throwaway compatibility states, and allow intermediate breakage only when planned, scoped, and reversible.
- **Experience first.** Trigger: product, UX, or feature-scope tradeoffs. Choose user delight over implementation convenience, justify every control, ship fewer polished features, and treat callers and maintainers as users too.
- **Exhaust the design space.** Trigger: a novel interaction or architectural decision with no precedent. Build two or three competing prototypes and compare them before committing.
- **Build the lever.** Trigger: any non-trivial work. Build the tool that does or proves the job, do the first unit by hand, then prove the tool by rerunning it. The lever is a project-native script, check, test, or delegate recipe, never a new framework.

### Architecture

- **Model the domain.** Trigger: stateful logic, branch-heavy code, or one shape assumption repeated across files. Encode it as a state machine, typed model, registry, discriminated union, reducer, or normalized collection instead of scattered conditionals. Do not force it onto clear, local code.
- **Boundary discipline.** Trigger: wiring validation, error handling, or framework adapters. Parse and narrow where data crosses a boundary; trust internal types; keep business logic pure and the shell thin.
- **Type system discipline.** Trigger: designing types or signatures. Make illegal states unrepresentable, brand semantic primitives, parse external data at the boundary, exhaust variants, and derive types from the authoritative schema. [Contracts](references/contracts.md) owns contract-first and the one-authority rule in full.
- **Make operations idempotent.** Trigger: commands, lifecycle steps, or loops that run amid crashes, restarts, and retries. Derive each step from current state, apply only the difference, and make leftovers recognizable as stale.
- **Migrate callers then delete legacy APIs.** Trigger: introducing a new internal API while old callers exist. Migrate and delete in one wave when no external compatibility promise applies; update tests to the new contract.
- **Separate before serializing shared state.** Trigger: concurrent actors might write the same file, branch, key, or object. Give each actor its own target and merge where state is read; serialize structurally only when one shared writer is a real invariant.

### Verification

- **Prove it works.** Trigger: after a task, before declaring it done. Run the feature, read the actual value, inspect the diff. A proxy, a self-report, or "it compiles" is not evidence. When a check fails, suspect the observation before the system.
- **Fix root causes.** Trigger: debugging. Reproduce first, ask why until the answer is a wrong decision, decide whether the triggering state is legitimate, and fix the pattern rather than the instance.
- **Sequence work into verifiable units.** Trigger: multi-step work, sweeps, migrations, and stacked commits or PRs. Each unit ends in a checkable state; do not advance until it is green; the failing test lands before the fix in Validate and in debugging, while Implement's first pass may defer new unit tests as [the reconciliation](references/principles.md#reconciliation-with-rill-gates) explains.
- **Test behavior, not implementation.** Trigger: writing, changing, or keeping a test. Assert what callers can observe. A test must fail when the behavior breaks and keep passing when only the internals change.
- **Explain the number.** Trigger: before measuring and before trusting, reporting, or acting on a measurement. Write the decision and noise floor first, name the limiter, and rule out what else the number could measure. Stop when the run-to-run spread is larger than the effect; keep the run count, spread, and limiter with the number.

### Delegation

- **Guard the context window.** Trigger: context filling up through large outputs, long files, repeated reads, or fan-out planning. Route bulk to subagents and keep summaries in the main thread, but keep the evidence actual and linked.
- **Never block on the human.** Trigger: tempted to ask "should I do X?" on reversible work. Proceed, present the result, and let the Owner course-correct. When you notice a problem, log it and fix it in the next round. Irreversible actions, product direction, and the specific evidence a stage requires still pause; see [the reconciliation](references/principles.md#reconciliation-with-rill-gates).

### Meta

- **Encode lessons in structure.** Trigger: writing the same instruction twice or noticing a recurring correction. Encode it as a lint, metadata flag, runtime check, script, or test. When it needs judgment, make it prominent and add the failure-mode example. If the fix is structural, only use the structural fix; the instruction is the symptom.

## Rill extensions

Three principles are Rill's own additions. They apply to every project, whatever its size.

### 1. Craft is quality

Craft is not decoration added after correctness. Naming, structure, spacing, typography, error copy, transitions, diagrams, and commit messages are part of the product and the method. Polished work is a product value in itself, not an optimization that must earn its cost. Implementation depth scales; craft does not get waived.

### 2. Project stewardship and upstream lineage

A project is a steward of the tools, ideas, standards, and people it builds on. Record what you adopt, adapt, or only take inspiration from; keep licenses, authorship, and notices accurate; prefer maintained upstream tools and native APIs; leave the project simpler and better documented than you found it. The durable register belongs in the project's existing documentation; [principle coverage](references/principles.md#maintained-provenance) shows the form Rill uses for its own lineage.

### 3. Invariant quality floor, depth scaled to complexity

Every project meets the same foundational floor. Complexity changes how much implementation, documentation, and verification depth is needed, never whether the floor applies.

| Floor, always | Depth scales with complexity |
| --- | --- |
| Correct behavior and honest failure and recovery paths | Number of workflows, states, and integrations |
| Security at real trust boundaries; no committed secrets | Threat surface, data sensitivity, external exposure |
| Genuine verification of the real artifact; no weakened or claimed checks | Test tiers, fixtures, browser and integration coverage |
| Coherent design and readable structure | Number of modules, actors, and concurrent writers |
| Complete, accurate user documentation and maintained repository identity | Audience size and public surface |
| Canonical contracts with one authority per shape | Number and volatility of contracts |
| Traceable upstream heritage and licenses | Breadth of adopted dependencies and ideas |
| Focused, verifiable commits and independent review where consequential | Blast radius and irreversibility |

A small project is not allowed to skip the floor, and a large project is not allowed to substitute volume for it. Effort is approved; purchased resources and protected actions are not implied.

## Boundaries with the Owner and evidence

- **The Owner decides** product goals, scope, acceptance, material tradeoffs, architecture replacement, and protected actions. Agents own research, design, implementation, tests, and routine operations inside that authorization.
- **Reversible execution proceeds.** Do not ask permission for work the approved scope already covers.
- **Evidence is recorded, not asserted.** A stage, checklist, generated file, or skill invocation is not proof of its outcome. Record actual commands, results, artifacts, and revisions in the native issue.
- **Never invent a fact.** Distinguish confirmed decisions, observed facts, external claims, inferences, and unknowns. Measurements carry their evidence or an explicit label.

## Choosing a path

- Use [rill-workflow](../rill-workflow/SKILL.md) for substantial, multi-stage, or uncertain work, and to resume from recorded evidence.
- Use [rill-quick-change](../rill-quick-change/SKILL.md) for one obvious, low-risk change. It applies the same philosophy and floor at proportionate depth.
- Use [rill-migration](../rill-migration/SKILL.md) before replacing or substantially restructuring an existing product.
- Use [verification tiers](references/verification-tiers.md) to size checks, [architecture and dead-code guidance](references/architecture-and-dead-code.md) when boundaries or dependencies change, and [documentation](../rill-documentation/SKILL.md) when behavior, contracts, or architecture change.

<!--
The philosophy adapts pstack (https://github.com/cursor/plugins/tree/main/pstack) at revision
ab87fbc2134ca71833bfb23e44ac4cb398960053, MIT, Copyright (c) 2026 Lauren Tan.
See references/principles.md for coverage, differences, and the license notice.
-->
