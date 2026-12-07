---
name: rill-deliver
description: Deliver a verified candidate through a focused pull request, prepare SemVer when requested, or audit a project portal. Use after final verification for PR handoff, before it for version preparation, or independently for portal work.
---

# Deliver

Apply the [shared philosophy](../rill/SKILL.md#the-philosophy) at this stage. Prove it works on the exact candidate, sequence commits as verifiable units, and keep craft and upstream lineage visible in the PR and portal.

Use only the applicable entry point:

- **Versioning:** If a version or release decision is in scope, use [versioning](references/versioning.md) before final verification so the version and changelog are reviewed with the candidate. Re-enter Validate for changed evidence. Do not tag, publish, or deploy merely because a PR is ready.
- **Portal:** For a repository-page audit or creation, use the [portal guidance](references/portal.md) with verified artifacts. An audit is read-only; creation or changes to external settings require their own authorization.
- **Pull request:** Start from [Validate](../rill-validate/SKILL.md)'s exact verified head, actual artifacts, and required human evidence. On GitHub use [Tasks](../rill-tasks/SKILL.md) for the native issue–branch–PR chain, metadata, checks, and post-merge cleanup. Use the equivalent native workflow on other hosts.

## Pull request

Inspect staged and unstaged changes and preserve unrelated work. If the head changed, return to Validate for the invalidated checks. Open a focused ready-for-review PR with a conventional `type(scope): subject` title unless draft was requested or required. The body should state why and link the issue, summarize changes and exclusions, call out material tradeoffs and compatibility or version impact, and report the actual commands, results and SHA, required remote checks pending, human/user evidence, and limitations. Link design and other artifacts where they help; do not paste long reports.

Verify the opened PR's exact head, intended base, applicable linking and metadata, and actual check state. No checks reported is not a pass. Do not push, merge, deploy, release, or publish without applicable authorization. After an authorized merge, verify the exact merged commit, issue closure and remaining branch/worktree state before any safe cleanup. PR delivery, merge, and release are distinct outcomes.
