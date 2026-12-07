# Principle coverage and provenance

Rill's foundational philosophy adapts Lauren Tan's Poteto principles from [pstack](https://github.com/cursor/plugins/tree/main/pstack). [rill](../SKILL.md) owns the actionable philosophy: each principle's trigger and what it changes. This file owns traceability: the reviewed revision, upstream differences, where each principle is carried, and how Rill reconciles conflicts. Where the two differ in wording, the SKILL.md governs behavior.

## Reviewed upstream

| Item | Value |
| --- | --- |
| Source | <https://github.com/cursor/plugins/tree/main/pstack> |
| Reviewed revision | `ab87fbc2134ca71833bfb23e44ac4cb398960053` (branch `main`, committed 2026-12-05) |
| License | MIT, Copyright (c) 2026 Lauren Tan |
| Principles reviewed | 24; same set as the installed pstack 0.15.51 snapshot |
| Reviewed on | 2026-12-07 |

The reviewed revision is authoritative. `backnotprop/pstack` is a standalone mirror of this upstream; it was cross-checked and its 24 principle leaves match at the reviewed time, but it is not the source of record. Upstream `main` had moved to `dc596cc050ee187d0a3d67360e764e4c8238f543` (2026-12-07 UTC) with no `pstack/` change; the pinned revision stays until a principle actually changes. Rill adapts the principles for its own lifecycle; it does not copy upstream prompts, playbooks, model slugs, worker configuration, or host-specific setup.

### Upstream revision differences

Verified by diffing the installed 0.15.51 snapshot against the pinned revision:

- `skills/poteto-mode/SKILL.md`: the installed snapshot has an extra two-line Claude Code adapter note; the pinned revision does not. The principle set and the rest of the file are identical.
- `skills/principle-type-system-discipline/SKILL.md`: the same two-line Claude Code adapter note is present only in the installed snapshot.
- The other 23 `principle-*` leaf files are byte-identical. The only differences are those two adapter notes, which are host setup, not principles, and Rill uses neither.

## Coverage

Every reviewed principle appears once, linked to its leaf at the pinned revision, with the place in Rill that carries it into practice. The trigger and implications are not repeated here; [rill](../SKILL.md#the-philosophy) is their single authoritative source.

### Core

| Principle | Carried in |
| --- | --- |
| [Laziness protocol](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-laziness-protocol/SKILL.md) | [rill](../SKILL.md), [quick change](../../rill-quick-change/SKILL.md), [validate](../../rill-validate/SKILL.md) cleanup |
| [Foundational thinking](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-foundational-thinking/SKILL.md) | [rill](../SKILL.md), [plan](../../rill-plan/SKILL.md), [implement](../../rill-implement/SKILL.md) |
| [Redesign from first principles](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-redesign-from-first-principles/SKILL.md) | [specify](../../rill-specify/SKILL.md), [migration](../../rill-migration/SKILL.md) |
| [Attack the premise](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-attack-the-premise/SKILL.md) | [rill](../SKILL.md); a reasoning step when a gate fails twice, not a separate stage |
| [Subtract before you add](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-subtract-before-you-add/SKILL.md) | [rill](../SKILL.md), [plan](../../rill-plan/SKILL.md), [validate](../../rill-validate/SKILL.md) cleanup |
| [Minimize reader load](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-minimize-reader-load/SKILL.md) | [implement](../../rill-implement/SKILL.md), [validate](../../rill-validate/SKILL.md) cleanup, [documentation](../../rill-documentation/SKILL.md) |
| [Outcome-oriented execution](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-outcome-oriented-execution/SKILL.md) | [migration](../../rill-migration/SKILL.md), [rill](../SKILL.md) |
| [Experience first](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-experience-first/SKILL.md) | [specify](../../rill-specify/SKILL.md), [rill](../SKILL.md) |
| [Exhaust the design space](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-exhaust-the-design-space/SKILL.md) | [plan](../../rill-plan/SKILL.md) prototype |
| [Build the lever](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-build-the-lever/SKILL.md) | [rill](../SKILL.md), [tasks](../../rill-tasks/SKILL.md), [implement](../../rill-implement/SKILL.md) |

### Architecture

| Principle | Carried in |
| --- | --- |
| [Model the domain](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-model-the-domain/SKILL.md) | [specify](../../rill-specify/SKILL.md) blueprint, [implement](../../rill-implement/SKILL.md) |
| [Boundary discipline](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-boundary-discipline/SKILL.md) | [plan](../../rill-plan/SKILL.md), [implement](../../rill-implement/SKILL.md), [migration](../../rill-migration/SKILL.md), [contracts](contracts.md) |
| [Type system discipline](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-type-system-discipline/SKILL.md) | [plan](../../rill-plan/SKILL.md), [implement](../../rill-implement/SKILL.md), [contracts](contracts.md) |
| [Make operations idempotent](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-make-operations-idempotent/SKILL.md) | [implement](../../rill-implement/SKILL.md), [workflow](../../rill-workflow/SKILL.md) resume |
| [Migrate callers then delete legacy APIs](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-migrate-callers-then-delete-legacy-apis/SKILL.md) | [validate](../../rill-validate/SKILL.md) cleanup, [migration](../../rill-migration/SKILL.md) |
| [Separate before serializing shared state](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-separate-before-serializing-shared-state/SKILL.md) | [workflow](../../rill-workflow/SKILL.md) one writer, [tasks](../../rill-tasks/SKILL.md) |

### Verification

| Principle | Carried in |
| --- | --- |
| [Prove it works](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-prove-it-works/SKILL.md) | [validate](../../rill-validate/SKILL.md), [deliver](../../rill-deliver/SKILL.md) |
| [Fix root causes](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-fix-root-causes/SKILL.md) | [validate](../../rill-validate/SKILL.md) |
| [Sequence work into verifiable units](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-sequence-verifiable-units/SKILL.md) | [tasks](../../rill-tasks/SKILL.md), [deliver](../../rill-deliver/SKILL.md), [workflow](../../rill-workflow/SKILL.md) stage order |
| [Test behavior, not implementation](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-test-behavior-not-implementation/SKILL.md) | [validate](../../rill-validate/SKILL.md), routing fixtures in [`evals/`](../../../evals/workflow-routing.json) |
| [Explain the number](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-explain-the-number/SKILL.md) | [rill](../SKILL.md), [validate](../../rill-validate/SKILL.md) second verification |

### Delegation

| Principle | Carried in |
| --- | --- |
| [Guard the context window](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-guard-the-context-window/SKILL.md) | [implement](../../rill-implement/SKILL.md) delegation, [workflow](../../rill-workflow/SKILL.md) handoff |
| [Never block on the human](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-never-block-on-the-human/SKILL.md) | [rill](../SKILL.md) and the [reconciliation](#reconciliation-with-rill-gates) below |

### Meta

| Principle | Carried in |
| --- | --- |
| [Encode lessons in structure](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-encode-lessons-in-structure/SKILL.md) | [rill](../SKILL.md), [documentation](../../rill-documentation/SKILL.md) |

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
- **Sequence verifiable units, without contradicting Implement's test timing.** The failing test lands before the fix in Validate and in debugging; Implement's first pass deliberately defers new unit tests to Validate's cleanup, so the first pass is a probe, not the fix. When the first pass itself fixes a defect, write the failing check before the change or record why it is deferred.
- **Encode lessons structurally, including this change.** Prefer a lint, schema, or test to another sentence. A repeated instruction in stage skills is a smell: fold it into the shared philosophy or a check instead of restating it per stage. This change keeps one short pointer per stage because it is a link, not a copy, and it is the seam that makes the philosophy reachable where the work happens; it does not restate a principle's text.
- **Never block, and still fix in the next round.** A problem noticed while waiting on a gate is logged and fixed after the gate resolves or on the next applicable unit; it never justifies advancing past the gate itself.
- **Independent review is a floor, not a principle.** Prove-it-works requires real verification by the agent; independent review of consequential work comes from the [quality floor](../SKILL.md#3-invariant-quality-floor-depth-scaled-to-complexity). When no independent reviewer exists, say so instead of implying one.

## Applied decisions in this repository

Concrete decisions where a principle changed what Rill did, kept as evidence rather than restated as policy.

| Decision | Principle | What changed |
| --- | --- | --- |
| [`60532df`](https://github.com/hughzadora/rill-framework/commit/60532df) consolidated eleven `foundation-*` skills into six lifecycle stages | Subtract before you add, without dropping safeguards | Deleted the duplicate skill tree and kept all 27 routing scenarios, so the subtraction removed structure, not protection. |
| [`02a71da`](https://github.com/hughzadora/rill-framework/commit/02a71da) made browser E2E conditional and added verification tiers | Invariant quality floor, depth scaled to complexity | Browser coverage left the unconditional path for material UI work only; type, unit, architecture, and dead-code checks stayed required at every tier. |
| [`8925658`](https://github.com/hughzadora/rill-framework/commit/8925658) scoped verification by issue impact | Explain the number, depth scaled to complexity | The check size now follows the change's blast radius, and skipped checks must be disclosed rather than assumed harmless. |
| [`54bff31`](https://github.com/hughzadora/rill-framework/commit/54bff31) distributed Rill through native marketplace manifests | Build the lever, without a new engine | The plugin ships with each host's own manifest and install command; no Rill runtime, installer, or orchestration layer was added. |
| [`dbf23b3`](https://github.com/hughzadora/rill-framework/commit/dbf23b3) added the 24 principles as one philosophy plus one coverage reference | No duplicate authoritative instructions | The principles live once in `rill` and once as provenance here; stage skills link to them instead of copying 24 separate principle skills. |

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
