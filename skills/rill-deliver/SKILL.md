---
name: rill-deliver
description: Verify a GitHub delivery candidate, link it to its issue, and report the exact revision and checks.
---

# GitHub delivery

Use GitHub's native issue, branch, and pull request relationships. Verify the intended base and exact remote head, applicable issue links, and actual check status. Record behavioral evidence, remaining gates, and breaking changes on the PR. Poteto Mode owns the delivery playbook; this skill adds GitHub-specific evidence and linkage. A PR handoff does not authorize merge, release, or deployment.

Use [rill-release](../rill-release/SKILL.md) for release decisions and [rill-portal](../rill-portal/SKILL.md) for GitHub portal work.
