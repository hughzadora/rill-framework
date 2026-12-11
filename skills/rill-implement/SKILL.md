---
name: rill-implement
description: Build and verify approved behavior in an active Rill session.
disable-model-invocation: true
---

# Implement

Confirm the authorized scope, applicable contracts, branch, and current behavior. Use the project's existing stack and relevant installed pstack skills. Reproduce defects with a failing check where feasible. Parse external input at its boundary and propagate typed values. Keep delegate outputs and file ownership explicit.

Run existing behavior and architecture checks for the affected scope. Add regression protection where existing checks miss the changed behavior. Preserve baseline assertions and document unrelated failures. Carry the actual candidate and remaining verification into [Validate](../rill-validate/SKILL.md).
