---
name: rill-quick-change
description: Apply the direct low-risk path to an explicit Rill task with one obvious approach. Use for narrow fixes and mechanical maintenance.
disable-model-invocation: true
---

# Quick change

Use one direct implementation-and-verification pass for a small change. Quick change shortens the lifecycle; it does not lower the [shared philosophy and quality floor](../rill/references/owner-policy.md). Apply the principles the change actually triggers, at proportionate depth.

1. Classify before editing using [rill-workflow](../rill-workflow/SKILL.md). This path is only for a narrow low-risk fix; if evidence expands scope or risk, route again instead of forcing the work through Quick Change. For one issue that needs multiple implementation or verification steps, use the host's native Todo/task tool before substantive work. Honor issue dependencies and update task state from evidence; do not create a second project tracker.
2. Inspect the affected code and current tests. Make the smallest correct change using the project's existing conventions and tools. If the change touches a contract or a generated artifact, update its authority and rerun the drift check; do not hand-edit a derived file. If it creates a real attribution or license obligation, update the project's [heritage record](../rill-heritage/SKILL.md) in the same change.
3. Do not add routine comments or speculative abstractions. Add or update a focused test when the change itself needs one; this quick path does not prohibit necessary tests.
4. Run the relevant existing checks and inspect the final diff. Use the [verification tiers](../rill/references/verification-tiers.md) for scope and browser applicability; do not run the full lifecycle.
5. Report the change, actual checks, and any limitation. Use the repository's normal GitHub issue/PR workflow when the change requires review.

The [invariant quality floor](../rill/references/owner-policy.md) still applies in full; only the depth changes. A quick change is a smaller unit of the same quality, not an exemption from it.
