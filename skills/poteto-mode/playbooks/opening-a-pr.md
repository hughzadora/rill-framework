### Opening a PR

Invoked at the end of a playbook that delivers a code change.

Use the verified task branch and preserve unrelated work. Run the available repository formatter and required checks before commit.

Title: `type(scope): subject`, naming a real symbol when one carries the change. Body: a concise briefing under 40 lines with `## Why`, `## What changed`, `## Scope`, `## Tradeoffs`, `## Blast Radius`, and `## Verification` headings in that order; omit empty sections.

Open a ready-for-review PR unless draft was requested. Use `gh pr create` on GitHub. Opening a PR does not authorize merge, release, or deployment.
