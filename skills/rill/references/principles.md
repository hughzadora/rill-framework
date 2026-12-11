# Principle coverage and provenance

This is the historical traceability record for Rill's adaptation of the Poteto principles. Current Rill policy lives in [Owner Policy](owner-policy.md). The separately installed pstack provides the upstream execution guidance.

## Reviewed upstream

| Item | Value |
| --- | --- |
| Source | <https://github.com/cursor/plugins/tree/main/pstack> |
| Reviewed revision | `ab87fbc2134ca71833bfb23e44ac4cb398960053` (branch `main`, committed 2026-12-05) |
| License | MIT, Copyright (c) 2026 Lauren Tan |
| Principles reviewed | 24; same set as the installed pstack 0.15.51 snapshot |
| Reviewed on | 2026-12-07 |

The reviewed revision is authoritative. `backnotprop/pstack` is a standalone mirror of this upstream; it was cross-checked and its 24 principle leaves match at the reviewed time, but it is not the source of record. Upstream `main` had moved to `dc596cc050ee187d0a3d67360e764e4c8238f543` (2026-12-07 UTC) with no `pstack/` change; the pinned revision stays until a principle actually changes.

### Upstream revision differences

Verified by diffing the installed 0.15.51 snapshot against the pinned revision:

- `skills/poteto-mode/SKILL.md`: the installed snapshot has an extra two-line Claude Code adapter note; the pinned revision does not. The principle set and the rest of the file are identical.
- `skills/principle-type-system-discipline/SKILL.md`: the same two-line Claude Code adapter note is present only in the installed snapshot.
- The other 23 `principle-*` leaf files are byte-identical. These two adapter notes are host setup, not principles. Rill leaves pstack's notes in place and follows the Claude Code adapter when invoking user-only helpers.

## Coverage

Each reviewed principle appears once, with links to its upstream leaf and historical Rill integration.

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
| [Never block on the human](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-never-block-on-the-human/SKILL.md) | [Owner Policy](owner-policy.md) |

### Meta

| Principle | Carried in |
| --- | --- |
| [Encode lessons in structure](https://github.com/cursor/plugins/blob/ab87fbc2134ca71833bfb23e44ac4cb398960053/pstack/skills/principle-encode-lessons-in-structure/SKILL.md) | [rill](../SKILL.md), [documentation](../../rill-documentation/SKILL.md) |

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
