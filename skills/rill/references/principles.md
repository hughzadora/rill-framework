# Principle coverage and provenance

Rill's foundational philosophy adapts Lauren Tan's Poteto principles from [pstack](https://github.com/cursor/plugins/tree/main/pstack). [rill](../SKILL.md) owns the actionable philosophy: what to do and when. This file owns traceability: what was reviewed, how each principle maps to Rill, what changed upstream, and how Rill reconciles conflicts. Where the two differ in wording, the SKILL.md governs behavior.

## Reviewed upstream

| Item | Value |
| --- | --- |
| Source | <https://github.com/cursor/plugins/tree/main/pstack> |
| Reviewed revision | `ab87fbc2134ca71833bfb23e44ac4cb398960053` (branch `main`, committed 2026-12-05) |
| License | MIT, Copyright (c) 2026 Lauren Tan |
| Principles reviewed | 24; identical to the installed pstack 0.15.51 snapshot |
| Reviewed on | 2026-12-07 |

The reviewed revision is authoritative. `backnotprop/pstack` is a standalone mirror of this upstream; it was cross-checked and its 24 principle leaves match at the reviewed time, but it is not the source of record. Upstream `main` had moved to `dc596cc050ee187d0a3d67360e764e4c8238f543` on 2026-12-07 with no `pstack/` change; the pinned revision stays until a principle actually changes. Where the installed snapshot and upstream differ, the difference is recorded below. Rill adapts the principles for its own lifecycle; it does not copy upstream prompts, playbooks, model slugs, worker configuration, or host-specific setup.

### Upstream revision differences

- `skills/poteto-mode/SKILL.md`: the installed 0.15.51 snapshot carries a Claude Code adapter note and omits the upstream `Harness` section; upstream `main` has the `Harness` section and no adapter note. Neither changes the principle set; Rill uses neither.
- `skills/principle-type-system-discipline/SKILL.md`: upstream `main` drops the Claude Code adapter note present in 0.15.51. The principle text is otherwise identical.
- All 24 `principle-*` leaf bodies match between the installed 0.15.51 snapshot and the reviewed revision; only the two adapter notes above differ, and neither is a principle.

## Coverage

Every reviewed principle appears once. "Rill application" names the skill or reference that carries the principle into practice; the trigger and implication columns condense the upstream leaf at the reviewed revision.

### Core

| Principle | Trigger | Concrete implications | Rill application |
| --- | --- | --- | --- |
| [Laziness protocol](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-laziness-protocol/SKILL.md) | Refactoring, sizing a diff, or tempted to add abstractions, layers, or signal threading | Consolidate repeated decisions behind one source of truth; make the smallest change that solves the problem; prefer deletion to boilerplate | [rill](../SKILL.md), [quick change](../../rill-quick-change/SKILL.md), [validate](../../rill-validate/SKILL.md) cleanup |
| [Foundational thinking](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-foundational-thinking/SKILL.md) | Before writing logic: core types and data structures, scaffold-versus-feature sequencing, shared concurrent state | Fix the data shape and access patterns first; land scaffolds that every later phase needs (CI, tests, shared types) before features; isolate state another actor can change | [rill](../SKILL.md), [plan](../../rill-plan/SKILL.md), [implement](../../rill-implement/SKILL.md) |
| [Redesign from first principles](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-redesign-from-first-principles/SKILL.md) | Integrating a new requirement into an existing design | Read every affected file; ask what you would build if the requirement had been foundational; propagate through types, docs, examples, and rationale; deliver incrementally | [plan](../../rill-plan/SKILL.md), [migration](../../rill-migration/SKILL.md) |
| [Attack the premise](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-attack-the-premise/SKILL.md) | Two or more fixes that share one premise have failed the same gate | Write the shared premise down; find an observation that differs if it is false; change what puts one part on the losing side instead of adding cleanup | [rill](../SKILL.md), [validate](../../rill-validate/SKILL.md) diagnosis, [verification tiers](verification-tiers.md) |
| [Subtract before you add](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-subtract-before-you-add/SKILL.md) | Sequencing an addition, refactor, or rewrite | Remove dead code, redundant validators, and stub references first; design for observed usage, not speculative cases; delete a reference with no novel content | [rill](../SKILL.md), [quick change](../../rill-quick-change/SKILL.md), [validate](../../rill-validate/SKILL.md) cleanup |
| [Minimize reader load](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-minimize-reader-load/SKILL.md) | Reviewing or shaping code that is hard to trace | Collapse one-caller wrappers and adapters without a second implementation; shrink mutable scope; name an invariant once at the boundary; a new reader should trace it in under 30 seconds | [implement](../../rill-implement/SKILL.md), [validate](../../rill-validate/SKILL.md) cleanup, [documentation](../../rill-documentation/SKILL.md) |
| [Outcome-oriented execution](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-outcome-oriented-execution/SKILL.md) | Planned rewrites and migrations with explicit phase boundaries | Converge on the target architecture instead of preserving throwaway compatibility states; allow intermediate breakage only when planned, scoped, and reversible; require full verification at plan completion | [migration](../../rill-migration/SKILL.md), [workflow](../../rill-workflow/SKILL.md), [implement](../../rill-implement/SKILL.md) |
| [Experience first](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-experience-first/SKILL.md) | Product, UX, or feature-scope tradeoffs | Choose user delight over implementation convenience; justify every control; ship fewer polished features; prototype in throwaway HTML; get transitions, spacing, feedback, and errors right; callers and maintainers are users too | [specify](../../rill-specify/SKILL.md), [plan](../../rill-plan/SKILL.md), [UI standards](engineering-standards.md#optional-web-and-ui) |
| [Exhaust the design space](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-exhaust-the-design-space/SKILL.md) | A novel interaction or architectural decision with no precedent | Build two or three competing prototypes and compare them side by side before committing; applies to product decisions that depend on feel, not logic | [plan](../../rill-plan/SKILL.md) |
| [Build the lever](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-build-the-lever/SKILL.md) | Any non-trivial work: edits, migrations, analyses, checks | Build the tool that does or proves the job (codemod, script, check, delegate recipe); do the first unit by hand, then prove the tool by rerunning it; make it rerunnable; smallest script, never a framework | [rill](../SKILL.md), [tasks](../../rill-tasks/SKILL.md), [validate](../../rill-validate/SKILL.md), [architecture checks](architecture-and-dead-code.md) |

### Architecture

| Principle | Trigger | Concrete implications | Rill application |
| --- | --- | --- | --- |
| [Model the domain](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-model-the-domain/SKILL.md) | Stateful logic, branch-heavy code, or one shape assumption repeated across files | Use a state machine, typed model, map or registry, discriminated union, reducer, or normalized collection instead of scattered conditionals; do not force it onto clear, local code | [specify](../../rill-specify/SKILL.md) blueprint, [plan](../../rill-plan/SKILL.md), [documentation](../../rill-documentation/SKILL.md) |
| [Boundary discipline](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-boundary-discipline/SKILL.md) | Wiring validation, error handling, or framework adapters | Parse and narrow at boundaries (CLI, config, network, external APIs); trust internal types; keep business logic pure and the shell thin; no re-validation inside | [plan](../../rill-plan/SKILL.md) contracts, [engineering standards](engineering-standards.md), [implement](../../rill-implement/SKILL.md) |
| [Type system discipline](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-type-system-discipline/SKILL.md) | Designing types, reviewing a signature, writing typed code | Make illegal states unrepresentable; brand semantic primitives; parse external data at the boundary; exhaust variants; derive types from the authoritative schema | [plan](../../rill-plan/SKILL.md), [implement](../../rill-implement/SKILL.md), [documentation](../../rill-documentation/SKILL.md) |
| [Make operations idempotent](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-make-operations-idempotent/SKILL.md) | Commands, lifecycle steps, or loops that run amid crashes, restarts, and retries | Derive each step from current state and apply only the difference; make leftovers recognizable as stale; write to a temporary path and rename; test a double run and a crash at each point | [workflow](../../rill-workflow/SKILL.md) resume, [tasks](../../rill-tasks/SKILL.md) sync |
| [Migrate callers then delete legacy APIs](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-migrate-callers-then-delete-legacy-apis/SKILL.md) | Introducing a new internal API while old callers exist | Migrate callers and delete the old API in one wave; update tests to the new contract; delete tests that protect pre-refactor internals; only when no external compatibility promise applies | [implement](../../rill-implement/SKILL.md), [validate](../../rill-validate/SKILL.md) cleanup, [migration](../../rill-migration/SKILL.md) |
| [Separate before serializing shared state](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-separate-before-serializing-shared-state/SKILL.md) | Concurrent actors might write the same file, branch, key, or object | Give each actor its own target and merge only where state is read; serialize structurally only when one shared writer is a real invariant; instructions are not concurrency control | [workflow](../../rill-workflow/SKILL.md) one writer, [tasks](../../rill-tasks/SKILL.md), [implement](../../rill-implement/SKILL.md) |

### Verification

| Principle | Trigger | Concrete implications | Rill application |
| --- | --- | --- | --- |
| [Prove it works](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-prove-it-works/SKILL.md) | After a task, before declaring it done | Run the feature, read the actual value, inspect the diff; proxies, self-reports, and "it compiles" do not count; script the check; when a check fails, suspect the observation before the system | [validate](../../rill-validate/SKILL.md), [verification tiers](verification-tiers.md), [implement](../../rill-implement/SKILL.md) |
| [Fix root causes](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-fix-root-causes/SKILL.md) | Debugging | Reproduce first; ask why until the answer is a wrong decision; decide whether the triggering state is legitimate; fix the pattern, not the instance; add the cheap always-on signal that would have shown it | [validate](../../rill-validate/SKILL.md), [implement](../../rill-implement/SKILL.md) |
| [Sequence work into verifiable units](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-sequence-verifiable-units/SKILL.md) | Multi-step work, sweeps, migrations, and stacking commits and PRs | Each unit ends in a checkable state; do not advance until it is green; failing test then fix; subtraction then reshape; baseline then treatment; each commit lands on its own | [workflow](../../rill-workflow/SKILL.md), [verification tiers](verification-tiers.md), [tasks](../../rill-tasks/SKILL.md) |
| [Test behavior, not implementation](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-test-behavior-not-implementation/SKILL.md) | Writing, changing, or keeping a test | Assert observable interface behavior; apply the break-the-behavior and change-the-internals thought experiments; derive expected values from the requirement; assert the error type; pair "never happens" with a case where it does | [implement](../../rill-implement/SKILL.md), [validate](../../rill-validate/SKILL.md), routing fixtures in [`evals/`](../../../evals/workflow-routing.json) |
| [Explain the number](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-explain-the-number/SKILL.md) | Before measuring, and before trusting, reporting, or acting on a measured number | Write the decision and noise floor before the run; name the limiter from a profile or counters; list what else the number could measure and rule each out; keep run count, spread, and limiter with the number | [validate](../../rill-validate/SKILL.md) second verification, [verification tiers](verification-tiers.md) |

### Delegation

| Principle | Trigger | Concrete implications | Rill application |
| --- | --- | --- | --- |
| [Guard the context window](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-guard-the-context-window/SKILL.md) | Context filling up: large outputs, long files, repeated reads, fan-out planning | Route bulk to subagents and keep summaries in the main thread; size phases, cap scope, set turn budgets, and account for mechanism costs | [workflow](../../rill-workflow/SKILL.md) handoff, [implement](../../rill-implement/SKILL.md) delegation |
| [Never block on the human](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-never-block-on-the-human/SKILL.md) | Tempted to ask "should I do X?" on reversible work | Proceed, then present; log a problem and fix it in the next round; irreversible actions still require confirmation; product direction comes from the human | [rill](../SKILL.md) and the [reconciliation](#reconciliation-with-rill-gates) below |

### Meta

| Principle | Trigger | Concrete implications | Rill application |
| --- | --- | --- | --- |
| [Encode lessons in structure](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-encode-lessons-in-structure/SKILL.md) | Writing the same instruction twice or noticing a recurring correction | Encode it as a lint, metadata flag, runtime check, script, or test; when it needs judgment, make it prominent and add the failure-mode example; a structural fix replaces the instruction | [rill](../SKILL.md), [documentation](../../rill-documentation/SKILL.md) validation, [verification tiers](verification-tiers.md) |

## Reconciliation with Rill gates

Rill keeps the principles intact and resolves their tension with its evidence and Owner boundaries explicitly.

- **Never block on the human, but do not bypass a required gate.** Reversible execution proceeds without asking. Product direction, scope changes, protected or irreversible actions, and the specific human evidence a stage requires (blueprint approval, HTML design approval, running-artifact inspection, representative-user testing) still pause. A gate is evidence, not a request for permission to work.
- **Smallest diff, without lowering the floor.** Laziness shrinks the change; it never removes required tests, checks, documentation, accessibility, or security work to make the diff smaller.
- **Outcome-oriented, without breaking the protected branch.** Intermediate breakage is allowed inside an approved, reversible migration phase on its own branch. A protected branch stays verifiable at every merged commit.
- **Subtract before adding, without dropping safeguards.** Remove duplicated prose, redundant layers, and unused code. Keep a check until a verified equivalent replaces it.
- **Build the lever, without a new engine.** A lever is a project-native script, check, test, or delegate recipe. It is not a Rill orchestration engine, generator, or catalog, and it stays inside the project's native toolchain.
- **Redesign from first principles, within approved architecture.** Redesign when the new requirement invalidates the design. Changing approved architecture, or replacing an existing product, still needs the Owner decision and migration dispositions.
- **Guard the context window, without losing evidence.** Summaries may move to the main thread; the verification evidence itself must still be actual and linked.
- **Explain the number, and never invent one.** Reported measurements carry their evidence or an explicit label (measured, inferred, estimate). Portal and documentation claims follow the same rule.

## Applied decisions in this repository

Concrete decisions where a principle changed what Rill did, kept as evidence rather than restated as policy.

| Decision | Principle | What changed |
| --- | --- | --- |
| [`60532df`](https://github.com/hughzadora/rill-framework/commit/60532df) consolidated eleven `foundation-*` skills into six lifecycle stages | Subtract before you add, without dropping safeguards | Deleted the duplicate skill tree and kept all 27 routing scenarios, so the subtraction removed structure, not protection. |
| [`02a71da`](https://github.com/hughzadora/rill-framework/commit/02a71da) made browser E2E conditional and added verification tiers | Invariant quality floor, depth scaled to complexity | Browser coverage left the unconditional path for material UI work only; type, unit, architecture, and dead-code checks stayed required at every tier. |
| [`8925658`](https://github.com/hughzadora/rill-framework/commit/8925658) scoped verification by issue impact | Explain the number, depth scaled to complexity | The check size now follows the change's blast radius, and skipped checks must be disclosed rather than assumed harmless. |
| [`54bff31`](https://github.com/hughzadora/rill-framework/commit/54bff31) distributed Rill through native marketplace manifests | Build the lever, without a new engine | The plugin ships with each host's own manifest and install command; no Rill runtime, installer, or orchestration layer was added. |
| [`dbf23b3`](https://github.com/hughzadora/rill-framework/commit/dbf23b3) added the 24 principles as one philosophy plus one coverage reference | No duplicate authoritative instructions | One philosophy and one traceability file replace 24 copied skills; stage skills link to them instead of restating the principles. |

## Maintained provenance

- The upstream leaves are MIT licensed; this adaptation keeps the license notice below.
- Rill names each principle, its trigger, and its concrete implications, and adds where Rill applies it. The wording is adapted and condensed for Rill's lifecycle; it is not a verbatim copy of the upstream files.
- Host-specific material is deliberately excluded: no upstream playbooks, subagent briefs, model slugs, worker configuration, setup commands, or Cursor/Claude harness mappings.
- Recheck this file when the upstream principle set, a reviewed leaf, or Rill's own application of a principle changes. Record the new revision and any difference here.

<!--
Adapted from pstack (https://github.com/cursor/plugins/tree/main/pstack), revision
ab87fbc2134ca71833bfb23e44ac4cb398960053, MIT License.

Copyright (c) 2026 Lauren Tan

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
-->
