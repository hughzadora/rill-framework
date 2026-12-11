---
name: rill-plan
description: Resolve material feasibility questions, define executable contracts, and obtain Owner review of actual HTML for material UI changes in an active Rill session.
disable-model-invocation: true
---

# Plan

Reuse confirmed intent and acceptance. Prototype only to resolve a consequential uncertainty. Compare materially different options with the smallest runnable spike, then record the result in the issue and discard the spike unless retained as evidence.

Define interfaces, state, failure, recovery, and compatibility using the [contract guidance](../rill/references/contracts.md). Follow the executable schema, interface, and implementation that actually own the boundary; inspect imports, tests, and Git to identify affected consumers. Do not maintain a canonical-sources map of the repository. Update required legal, security, or operational guidance only when its purpose changes.

For material UI changes, render runnable HTML under the project's [UI standards](../rill/references/engineering-standards.md#optional-web-and-ui). Show representative content, states, responsiveness, and interaction. Check accessibility on the actual design. Present the actual HTML for Owner review and record approval or explicit override before implementing the affected UI.
