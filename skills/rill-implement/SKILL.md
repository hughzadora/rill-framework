---
name: rill-implement
description: Build the first working production pass of an approved substantial change and run existing behavior tests. Use after applicable Specify, Plan, and Tasks exit criteria are met, before integration testing and cleanup.
---

# Implement

Apply the [shared philosophy](../rill/SKILL.md#the-philosophy) at this stage. Foundational thinking, boundary and type-system discipline, model-the-domain, and idempotent operations shape the code; build the lever for non-trivial work and keep the change readable.

Start from the approved intent, design and contracts, and the scope and branch established by [Tasks](../rill-tasks/SKILL.md). Confirm existing behavior and tests before editing. Build the smallest complete working slice in the project's current stack; use the planned state ownership, data shapes, and interfaces. Parse external input at the real boundary with the contract's schema and pass typed values inward; do not re-validate inside. Do not add speculative behavior, compatibility layers, or alternate implementations.

- Make the first pass readable through names, types, and structure. Do not add comments or new unit tests on this pass; Validate's cleanup step owns necessary rationale comments and focused unit tests. If this pass fixes a defect rather than adding new scope, write the failing check first, or record why it is deferred to Validate, so the fix is still proven against the failure it removes.
- Run existing relevant behavior tests, including unit regressions. Fix regressions before handoff without removing or weakening assertions. Lint and type checks do not substitute for behavior tests.
- For affected module boundaries, use the project's configured [architecture checks](../rill/references/architecture-and-dead-code.md); resolve new violations and record unrelated baseline failures.
- Delegate writing only for isolated, precisely bounded work with explicit files, contracts, and observable success. The primary agent owns integration and final verification. Preserve unrelated work.

Hand the working change, implementation revision, test evidence, and known gaps to [Validate](../rill-validate/SKILL.md) for integration testing. Do not do broad cleanup or final review in this pass.
