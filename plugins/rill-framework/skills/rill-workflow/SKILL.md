---
name: rill-workflow
description: Route and resume applicable engineering responsibilities in an active Rill session.
disable-model-invocation: true
---

# Rill workflow

## Classify the request

Classify by intended outcome, evidence, affected scope, dependencies, and risk; the Owner does not need to name a stage.

- A factual or read-only lookup needs no execution plan unless the evidence requires multi-step work.
- An audit, review, or diagnosis stays read-only until the user authorizes implementation. Report findings against the requested scope.
- One obvious, narrow, low-risk fix uses [Quick Change](../rill-quick-change/SKILL.md). A large or dependency-rich change is not a quick change.
- New or substantial behavior uses only the applicable existing responsibilities among Specify, Plan, Tasks, Implement, Validate, and Deliver. Replacement or migration uses [Migration](../rill-migration/SKILL.md). Release work uses Deliver's existing versioning guidance.
- Unresolved product intent or a material tradeoff uses Brainstorming and Grilling. Resolve routine technical choices autonomously.

Reclassify if evidence changes the outcome, scope, dependencies, or risk. Preserve review-only authority; do not turn a requested audit into changes.

## Route by evidence

Start from the user's intent, existing issue, decisions, code, tests, and artifacts. Route once by evidence and risk:

- Resolve incomplete product intent with [Brainstorming](../brainstorming/SKILL.md), then use [Grilling](../grilling/SKILL.md) for consequential requirements. Ask only for the material Owner decision that remains open.
- Use [Quick Change](../rill-quick-change/SKILL.md) for one obvious low-risk fix.
- Use [Migration](../rill-migration/SKILL.md) when replacing an existing behavior or system.
- For substantial work, apply the relevant responsibilities among [Specify](../rill-specify/SKILL.md), [Plan](../rill-plan/SKILL.md), [Tasks](../rill-tasks/SKILL.md), [Implement](../rill-implement/SKILL.md), [Validate](../rill-validate/SKILL.md), and [Deliver](../rill-deliver/SKILL.md). Reuse outcomes that already hold; do not manufacture stages or artifacts.
- Enter Observe or Evolve only when actual evidence or a new task warrants follow-up.

## Plan and track active work

Before substantive implementation or multi-step verification, use the host's real native Todo/task/plan tool to record the complete proportionate executable breakdown, including applicable diagnosis, implementation, verification, independent review, PR preparation, and cleanup. A quick fix may use a short plan. Do not invent a Todo for a simple lookup. For a bounded review or correction cycle, include the current same-problem attempt count and candidate review round in the task description; carry counts through retries and resumes without renaming resets.

For an existing issue, follow its actual ordered acceptance and native dependencies; do not start blocked work or invent relationships. Keep the GitHub Issue as project scope and acceptance authority. The native Todo is current-session execution state, not a second project tracker. Update status only when work begins, evidence passes, work is blocked, or prior evidence is invalidated. Reopen affected items when scope or a check changes. On resume, reconcile the issue, branch, candidate, and evidence before continuing; do not duplicate completed work or trackers. If the host has no native task tool, state that limitation and keep the smallest necessary in-session plan.

## Review and retry boundary

Only these findings block delivery: (1) material deviation from approved architecture, contracts, or distribution boundary; (2) behavior regression or failed required acceptance; (3) security or privacy defect; (4) release, upgrade, rollback, or recovery defect; (5) a broken, bypassed, or ineffective required quality gate. Every blocker names the violated requirement, reproducible evidence, and impact. Minor polish, wording or naming preference, and optional optimization are advisory; record briefly if useful, then advance without another review solely for them.

For one unresolved problem, allow at most three actual corrective attempts, each based on a new root-cause hypothesis and followed by affected verification. For one delivery candidate, allow at most three blocking correction, reverification, and review rounds; initial implementation and first review are not remediation rounds. Carry counts across resumes and delegates. Re-review the affected change and remaining blockers unless material impact requires more. When blockers and required gates pass, advance immediately. If the third attempt or round leaves a blocker, stop dependent work and report evidence, attempts, remaining risk, and the decision needed. Never skip a gate or simulate independent review. This shared boundary governs Validate, Quick Change, workflow, Deliver, and pstack handoffs; do not make another review service.

## Use the local toolchain

For active Rill work, prefer the Owner's available modern local tools when relevant: Git/gh, rg and fd/fdfind, bat/batcat or bounded reads, ast-grep (`sg`), difftastic (`difft`) or configured delta, jq and Mike Farah yq, eza/tree, project-native checks/LSP/compiler/tests, and RTK for supported repetitive output. Use configured codebase-memory, QMD, or CocoIndex Code retrieval only when useful and confirm scope/freshness; source, tests, and compiler output remain authoritative. Use mise's configured shared runtimes and project pins, plus the repository's native package manager.

Before calling a needed tool missing, check PATH, aliases, shims, mise configuration, and equivalent tools. A missing free baseline tool may be supplied through an already authorized managed channel if needed; verify its executable and version. Avoid blanket provisioning, privileged or system-wide changes, unreviewed installer scripts, paid services, and overriding project pins. Use an existing equivalent, safe fallback, or report the exact blocker. Do not send private project data to unapproved external services.

## Execute and resume

The agent chooses and invokes or reads the next applicable skill without asking the Owner to select a stage or say “continue”. Rill's stage skills are user-invocable in this host, so read the applicable installed `SKILL.md` directly at the point of need; a direct read is guidance, not a native skill call, and neither is execution evidence. After a real decision or acceptance, continue automatically within scope. A failed check or actionable review returns to implementation; rerun affected verification. On resume, inspect the issue, branch, code, and artifacts, reuse valid decisions, and restart only invalidated work.

Use installed pstack guidance when relevant. Keep its execution model, Rill's Owner Policy, real acceptance gates, and protected actions. Stop at a material unresolved decision, required human acceptance, protected action, blocker, or completion of the authorized work.
