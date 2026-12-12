---
name: rill-workflow
description: Route and resume applicable engineering responsibilities in an active Rill session.
disable-model-invocation: true
---

# Rill workflow

## Route by evidence

Start from the user's intent, existing issue, decisions, code, tests, and artifacts. Route once by evidence and risk:

- Resolve incomplete product intent with [Brainstorming](../brainstorming/SKILL.md), then use [Grilling](../grilling/SKILL.md) for consequential requirements. Ask only for the material Owner decision that remains open.
- Use [Quick Change](../rill-quick-change/SKILL.md) for one obvious low-risk fix.
- Use [Migration](../rill-migration/SKILL.md) when replacing an existing behavior or system.
- For substantial work, apply the relevant responsibilities among [Specify](../rill-specify/SKILL.md), [Plan](../rill-plan/SKILL.md), [Tasks](../rill-tasks/SKILL.md), [Implement](../rill-implement/SKILL.md), [Validate](../rill-validate/SKILL.md), and [Deliver](../rill-deliver/SKILL.md). Reuse outcomes that already hold; do not manufacture stages or artifacts.
- Enter Observe or Evolve only when actual evidence or a new task warrants follow-up.

## Execute and resume

The agent chooses and invokes or reads the next applicable skill without asking the Owner to select a stage or say “continue”. Rill's stage skills are user-invocable in this host, so read the applicable installed `SKILL.md` directly at the point of need; a direct read is guidance, not a native skill call, and neither is execution evidence. After a real decision or acceptance, continue automatically within scope. A failed check or actionable review returns to implementation; rerun affected verification. On resume, inspect the issue, branch, code, and artifacts, reuse valid decisions, and restart only invalidated work.

Use installed pstack guidance when relevant. Keep its execution model, Rill's Owner Policy, real acceptance gates, and protected actions. Stop at a material unresolved decision, required human acceptance, protected action, blocker, or completion of the authorized work.
