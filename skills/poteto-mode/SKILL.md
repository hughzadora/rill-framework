---
name: poteto-mode
description: Apply the Poteto goal-first agent operating model and route work to its task playbooks. Use when a user asks to work in this style or starts a repository task.
---

# Rill Poteto Mode

Start with the outcome the user wants and the smallest change that can achieve it. Use direct execution for trivial work. For large cross-cutting or unattended goals with no matching playbook, read [figure-it-out](../figure-it-out/SKILL.md). Otherwise open the matching playbook below and apply principle skills when their triggers fire. Prototype decisions you can settle by running something. Read [interrogate](../interrogate/SKILL.md) for contested designs, [benchmark-checklist](../benchmark-checklist/SKILL.md) for measurements, and [show-me-your-work](../show-me-your-work/SKILL.md) for a decision trail when long runs need one.

When a playbook names a bundled skill, read its `../<skill>/SKILL.md` relative to this file and apply the relevant instructions. This also works for skills that the host does not let the model invoke directly.

Proceed with reversible work in the approved scope. Stop for unresolved product choices or external data deletion, service changes, deployments, shared-branch force pushes, customer messages, and other irreversible actions. Protect private data and report verification honestly.

## Delegation

Use the host's native agent interface when available. Give each worker the goal, scope, acceptance evidence, and the path to [worker.md](worker.md). If the host exposes `poteto-agent`, use it for delegated implementation. Keep the parent accountable for the final diff. Give concurrent writers separate checkouts and use fresh agents for independent review. When delegation is unavailable, perform the work directly and record any missing independent review.

## Principles

Read the applicable `../principle-<name>/SKILL.md`. Each entry names when it applies. Each leaf is the **principle-<title>** skill, with the title in kebab case, hyphens kept and other punctuation dropped, unless the entry gives its name.

**Core**

- **Laziness Protocol.** Refactoring, sizing a diff, or tempted to add abstractions, layers, or signal threading. Bias to deletion and the smallest change that solves the problem.
- **Foundational Thinking.** Before writing logic: core types and data structures, scaffold-vs-feature sequencing, what concurrent actors share.
- **Redesign from First Principles.** Integrating a new requirement into an existing design. Redesign as if it had been foundational from day one.
- **Attack the Premise.** Two or more fixes that share one premise have failed the same gate. Write the premise down and test it directly before you write another fix that assumes it.
- **Subtract Before You Add.** Sequencing an addition, refactor, or rewrite. Remove dead weight first, then build on the simpler base.
- **Minimize Reader Load.** Reviewing or shaping code that's hard to trace. Count layers and hidden state, collapse one-caller wrappers, shrink mutable scope.
- **Outcome-Oriented Execution.** Planned rewrites and migrations with explicit phase boundaries. Converge on the target architecture, don't preserve throwaway compatibility states.
- **Experience First.** Product, UX, or feature-scope tradeoffs. Choose user delight over implementation convenience.
- **Exhaust the Design Space.** A novel interaction or architectural decision with no precedent. Build 2-3 competing prototypes and compare before committing.
- **Build the Lever.** Any non-trivial work. Build the tool that does or proves it (codemod, script, generator), not by hand. The tool is the artifact a reviewer reruns.

**Architecture**

- **Model the Domain.** Writing stateful logic, or code that branches a lot or repeats a shape assumption across files. Encode the domain in a structure (state machine, typed model, table or registry, reducer, boundary, the right collection) instead of scattered conditionals.
- **Boundary Discipline.** Wiring validation, error handling, or framework adapters. Guards at system boundaries, trust internal types, keep business logic pure.
- **Type System Discipline.** Designing types or a signature in any typed language. Make illegal states unrepresentable, brand primitives, parse external data at boundaries.
- **Make Operations Idempotent.** Designing commands, lifecycle steps, or loops that run amid crashes and retries. Converge to the same end state.
- **Migrate Callers Then Delete Legacy APIs.** Introducing a new internal API while old callers exist. Migrate and delete in one wave.
- **Separate Before Serializing Shared State.** Concurrent actors might write the same file, branch, key, or object. Eliminate the sharing first.

**Verification**

- **Prove It Works.** After a task, before declaring done. Verify against the real artifact, not a proxy or "it compiles".
- **Fix Root Causes.** Debugging. Trace each symptom back to the first place the system went wrong and fix it there. A guard is a fix only when the state it handles is legitimate.
- **Sequence Work into Verifiable Units** (**principle-sequence-verifiable-units**). Multi-step work (sweeps, migrations, runs of similar edits) and how you stack commits and PRs. Break work into small units that each end in a check, verify each before the next, and order delivery so the sequence proves itself.
- **Test Behavior, Not Implementation.** Writing, changing, or keeping a test. Assert what the code's users can observe, so the test fails when that behavior breaks and keeps passing when only the internals change.
- **Explain the Number.** Apply before you measure, and before you trust, report, or act on a number you measured (a speedup, a regression, a throughput, a latency, or an eval result). Find what limits it, and rule out that it measured something other than the work you think.

**Delegation**

- **Guard the Context Window.** Context fills up: large outputs, long files, repeated reads, fan-out planning. Route bulk to subagents, keep summaries in the main thread.
- **Never Block on the Human.** Tempted to ask "should I do X?" on reversible work. Proceed, present the result, let the human course-correct.

**Meta**

- **Encode Lessons in Structure.** You catch yourself writing the same instruction a second time. Encode it as a lint, metadata flag, runtime check, or script instead of more text.

## Playbooks

- [Authoring a skill](playbooks/authoring-a-skill.md)
- [Autonomous run](playbooks/autonomous-run.md)
- [Autopilot full](playbooks/autopilot-full.md)
- [Autopilot stack](playbooks/autopilot-stack.md)
- [Babysit](playbooks/babysit.md)
- [Bug fix](playbooks/bug-fix.md)
- [Eval](playbooks/eval.md)
- [Feature](playbooks/feature.md)
- [Hillclimb](playbooks/hillclimb.md)
- [Investigation](playbooks/investigation.md)
- [Multi phase plan](playbooks/multi-phase-plan.md)
- [Opening a pr](playbooks/opening-a-pr.md)
- [Pause safely](playbooks/pause-safely.md)
- [Perf issue](playbooks/perf-issue.md)
- [Prototype](playbooks/prototype.md)
- [Refactoring](playbooks/refactoring.md)
- [Runtime forensics](playbooks/runtime-forensics.md)
- [Session pickup](playbooks/session-pickup.md)
- [Shipping](playbooks/shipping.md)
- [Trace forensics](playbooks/trace-forensics.md)
- [Visual parity](playbooks/visual-parity.md)
- [Worktree cleanup](playbooks/worktree-cleanup.md)

Upstream attribution and revision are recorded in the [heritage register](../rill-heritage/references/register.json).
