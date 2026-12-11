---
name: rill-implement
description: Build and verify approved behavior in an active Rill session.
disable-model-invocation: true
---

# Implement

Confirm the authorized scope, applicable contracts, branch, and current behavior. Use the project's existing stack and relevant installed pstack skills. Reproduce defects with a failing check where feasible. Parse external input at its boundary and propagate typed values. Keep delegate outputs and file ownership explicit.

Run existing behavior and architecture checks for the affected scope. Add regression protection where existing checks miss the changed behavior. Preserve baseline assertions and record unrelated failures without fixing them out of scope.

When the affected checks pass, continue automatically into [Validate](../rill-validate/SKILL.md) with the actual candidate. When a check or review fails, fix the cause here and rerun the affected checks before continuing. Stop only for an unresolved product decision, required human acceptance, protected action, or blocker.
