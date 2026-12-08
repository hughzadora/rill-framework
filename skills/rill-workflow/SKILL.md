---
name: rill-workflow
description: Route substantial product and engineering work through Rill ADLC and its spec-driven development stages. Use for new capabilities, material changes, and multi-stage delivery; send routine low-risk fixes to rill-quick-change.
---

# Rill workflow

Load [rill](../rill/SKILL.md) for the shared philosophy and the [principle coverage](../rill/references/principles.md) when a decision needs its trigger, implications, or provenance. Use this map to choose the current stage; the stage skill owns how to do the work.

## Rill ADLC

[rill](../rill/SKILL.md#rill-adlc) owns the lifecycle definition and each phase's meaning. This router owns where work enters it: Discovery is this router; Specify → Deliver are the SDD stages in the table below, and their order, gates, and handoffs are authoritative; Observe and Evolve are the entry paths below that follow delivery.

The lifecycle is resumable from recorded evidence. Reuse a current stage result instead of repeating it.

## Choose the entry path

- One obvious, low-risk change: use [rill-quick-change](../rill-quick-change/SKILL.md) directly. Do not produce a prototype, design, or lifecycle checklist for a routine fix.
- Bounded defect or behavior-preserving maintenance: reproduce it or establish a baseline, make the focused fix or refactor, then use only the parts of [Validate](../rill-validate/SKILL.md) needed to prove the result. Do not restart discovery unless the approved behavior needs to change.
- Existing-product replacement or major restructuring: use [rill-migration](../rill-migration/SKILL.md) for inventory, disposition, and rollback readiness, then enter this map with the recorded evidence. A skill reorganization or ordinary refactor with no product replacement does not require migration.
- Standalone portal work: use [Deliver](../rill-deliver/SKILL.md) in portal mode; a read-only audit does not need a development branch.
- **Observe (after delivery):** record actual use, failures, recovery, and measurements in the native issue or the project's own documentation, with the candidate revision they refer to. Observation is evidence, not a requirement. If nothing is observed, say so rather than inventing feedback.
- **Evolve (from observation):** classify each observation as no action, maintenance, quick change, or a new discovery, and re-enter at the first incomplete applicable stage. Product direction and scope changes it implies are an Owner decision, not an agent one. A recorded observation that no one acts on stays visible rather than silently dropped.

**Non-interactive callers.** A headless session does not reliably select a stage from the skill descriptions alone: in the measured baseline the descriptions triggered a stage in two of six tasks, and once the wrong one. When a script, CI job, or other caller runs without a human in the loop, name the entry skill explicitly (`Use the rill-workflow skill to handle this task: …`) instead of sending the bare task, and treat the caller's issue or artifact as the record.

## SDD stage map

| Stage | Entry | Handoff |
| --- | --- | --- |
| [Specify](../rill-specify/SKILL.md) | Request, evidence, and existing decisions | Confirmed intent, scope, acceptance, and Owner-approved product blueprint when product structure changes |
| [Plan](../rill-plan/SKILL.md) | Confirmed intent and approved or inapplicable blueprint | Feasibility evidence where useful, executable contracts where needed, and Owner-approved HTML design for material UI work |
| [Tasks](../rill-tasks/SKILL.md) | Approved scope, contracts, and dependencies | Bounded, ordered native issues as needed; canonical issue and verified linked branch before substantial GitHub implementation |
| [Implement](../rill-implement/SKILL.md) | Approved inputs and applicable task/branch checks | First working change and existing relevant behavior tests |
| [Validate](../rill-validate/SKILL.md) | First working change and acceptance | **Integration and user testing → cleanup → second verification**, in that order; evidence on the final candidate and all required human gates |
| [Deliver](../rill-deliver/SKILL.md) | Verified candidate and required human evidence | Linked PR and verified remote state; version or portal work only if applicable |

The stage table is the authority for order. The required human gates are: Owner approval of the product blueprint when structure changes (Specify), Owner approval of actual HTML for material UI (Plan), and real human inspection of the running artifact plus representative-user testing where acceptance requires it (Validate). Record each as pending until the Owner responds; autonomy never substitutes for one.

Start from the first incomplete applicable stage, not necessarily Specify. Read the existing issue at intake even before the Tasks stage. Use the stage skill's entry criteria; record `N/A` with a concrete reason for inapplicable work. If requested delivery includes a version decision, use Deliver's versioning guidance before final verification so the version and changelog are in the verified diff. For changes to behavior, data/API contracts, or architecture boundaries, use [rill-documentation](../rill-documentation/SKILL.md) in the same change.

Reuse recorded migration readiness when current; being ready to enter Specify or Plan does not imply that the migration itself passed validation.

Use Spec Kit only for work of suitable complexity in a project that has adopted it. Use that project's native integration without duplicating the canonical product Markdown, executable contracts, or GitHub tasks in a parallel spec/plan/task tree. Optional upstream playbooks may help with individual steps if the host actually provides them and they fit these gates; none are prerequisites.

Every stage applies the same [philosophy and quality floor](../rill/SKILL.md#the-philosophy), including the three Rill extensions. Depth scales with the work; the floor does not.

## Record, invoke, and resume

1. Use the existing native issue as the durable record. For multi-step work, derive a session TODO from acceptance, native dependencies, and gates when the host has one. Keep the parent handoff short: link current, completed, and next children, evidence/SHA, and blockers. Do not mirror the TODO into another tracker. The issue summary is enough when there is no native TODO.
2. Before proceeding, verify actual artifacts, decisions, candidate revision, scope, and writer ownership. Keep one writer per branch/worktree; an issue and a TODO are not locks. Reuse completed work and evidence while still valid; reopen only what new evidence invalidates, using the [verification tiers](../rill/references/verification-tiers.md).
3. After meeting a stage's exit criteria, record the artifact, candidate revision, results, and `handoff pending: <next skill>` in the issue. In the same active session, invoke its Skill with those inputs using the identifier from native discovery (including a plugin namespace where the host assigns one). Record the stage as started only after it is invoked. Inside a stage, record the next unfinished step when pausing; do not re-invoke the same skill to advance to its next step.
4. If native invocation is unavailable, read the exact linked `SKILL.md` and continue in-session, recording direct loading, not native invocation. If neither works, stop at the boundary and name the next skill and the issue/artifact inputs needed. A loaded skill, checklist, or successful command is not proof of its exit criteria.
5. At a required Owner decision, human inspection, or representative-user gate, record the exact pending action and do not advance past it. Continue only independent work that does not depend on that evidence. When evidence arrives, resume from the first incomplete step on the still-valid candidate; do not repeat passed work or start a second writer.
