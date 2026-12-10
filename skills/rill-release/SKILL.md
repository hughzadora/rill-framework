---
name: rill-release
description: Apply this repository's deterministic version allocator and immutable GitHub release policy. Use when a release version or publication decision is in scope.
---

# Release

`plugin.json` is the version authority. Run the release planner and verifier; do not hardcode a version. Releases are immutable GitHub Release assets produced by the authorized release workflow. Planning and local tarball verification are read-only. Tagging, publishing, or deployment requires explicit authorization.
