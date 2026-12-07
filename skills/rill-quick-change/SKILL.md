---
name: rill-quick-change
description: Handle a trivial, low-risk, one-step change without the full staged lifecycle. Use for small obvious fixes, copy changes, narrow maintenance, and mechanical edits where brainstorming, prototyping, and design add no value.
---

# Quick change

Use one direct implementation-and-verification pass for a small change. Quick change shortens the lifecycle; it does not lower the [shared philosophy and quality floor](../rill/SKILL.md#the-philosophy). Apply the principles the change actually triggers, at proportionate depth.

1. Confirm the request is narrow, low-risk, and has one obvious approach. If it changes an approved product contract, crosses modules, or has material design uncertainty, route to [rill-workflow](../rill-workflow/SKILL.md).
2. Inspect the affected code and current tests. Make the smallest correct change using the project's existing conventions and tools. If the change touches a contract or a generated artifact, update its authority and rerun the drift check; do not hand-edit a derived file. If it adopts, drops, or bumps a dependency, tool, standard, or design idea, update the [heritage register](../rill-heritage/SKILL.md) in the same change.
3. Do not add routine comments or speculative abstractions. Add or update a focused test when the change itself needs one; this quick path does not prohibit necessary tests.
4. Run the relevant existing checks and inspect the final diff. Use the [verification tiers](../rill/references/verification-tiers.md) for scope and browser applicability; do not run the full lifecycle.
5. Report the change, actual checks, and any limitation. Use the repository's normal GitHub issue/PR workflow when the change requires review.

The [invariant quality floor](../rill/SKILL.md#3-invariant-quality-floor-depth-scaled-to-complexity) still applies in full; only the depth changes. A quick change is a smaller unit of the same quality, not an exemption from it.
