---
name: rill-workflow
description: Choose and resume applicable engineering responsibilities in an active Rill session.
disable-model-invocation: true
---

# Rill workflow

## Route by evidence and risk

- **Discovery:** read the existing issue, decisions, and affected system. Use [Brainstorming](../brainstorming/SKILL.md) for unresolved product intent and [Grilling](../grilling/SKILL.md) for consequential requirements or proposals. Reuse approvals that still apply.
- **Quick Change:** use [the direct path](../rill-quick-change/SKILL.md) for one obvious, low-risk fix. For broader maintenance, establish the relevant baseline and verify the affected scope.
- **Specify → Plan → Tasks → Implement → Validate → Deliver:** apply the responsibilities needed for substantial work. Load [Specify](../rill-specify/SKILL.md), [Plan](../rill-plan/SKILL.md), [Tasks](../rill-tasks/SKILL.md), [Implement](../rill-implement/SKILL.md), [Validate](../rill-validate/SKILL.md), and [Deliver](../rill-deliver/SKILL.md) when each becomes relevant. Use Spec Kit only when the project has adopted it and its process fits. Keep the existing product document, contracts, and issue authoritative.
- **Migration:** establish inventory, dispositions, and recovery before changing product behavior using [Migration](../rill-migration/SKILL.md).
- **Observe → Evolve:** record actual use, failures, recovery, and measurements. Re-enter at the first applicable responsibility whose evidence requires new work.

## Execute and resume

Choose, combine, or revisit responsibilities by scope, risk, and evidence. Coordinate execution through installed pstack. Keep [Owner Policy](../rill/references/owner-policy.md), applicable contracts, protected actions, and actual acceptance gates in effect. Delegate only with explicit scope, inputs, and output.

On resume, read the existing issue, branch, current code and artifacts. Compare the candidate with the last verified revision and continue the first incomplete applicable responsibility. Reuse current decisions and rerun verification invalidated by changed scope or candidate. Keep evidence in the native issue and PR.
