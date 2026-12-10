---
name: no-comments
description: "Spawn Comment Sicko, fix accepted findings, and offer encodings for claimed constraints."
disable-model-invocation: true
---

# No comments

Scope the candidate diff. Use the host’s independent reviewer interface with the [Comment Sicko brief](../../agents/comment-sicko.md) when available. Report a missing independent review.

Remove narration, commented-out code, stale rationale, and restatements. Preserve legal notices, public API contracts, required directives, and verified constraints imposed by the platform. When a comment carries an active safety or correctness rule, encode and verify the rule before deleting its prose. Keep the comment when the rule cannot safely be encoded within scope.

Check suppressions against the actual rule. Fix root causes within scope and report verified exceptions or remaining issues.
