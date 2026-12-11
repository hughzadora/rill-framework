---
name: rill-heritage
description: Record the upstream attribution and license provenance a project actually needs. Use when adopting, adapting, vendoring, or redistributing someone else's work, or when a license notice is required.
disable-model-invocation: true
---

# Heritage

Use after an explicit Rill invocation or trusted project opt-in, when the change adopts upstream work.

Record only what attribution, licensing, or maintenance actually requires: the source, its license, the reviewed revision, and where the work is used. Do not maintain a dependency inventory, duplicate version values from manifests, or catalog every tool the project runs.

## When this matters

- Vendoring or substantially adapting upstream code or text.
- Redistributing a dependency whose license requires a notice.
- Adopting a design idea that should credit its source.
- A license or attribution obligation changes.

A project with no such obligations needs no heritage record. Do not create one to satisfy a process.

## What to record

For each item that needs it, keep the minimum in the project's existing documentation or notices file:

| Field | Meaning |
| --- | --- |
| Source | Authoritative URL, plus the revision reviewed when one exists. |
| License | SPDX identifier, or `unknown` when unverified. |
| Notice | Where the upstream license or copyright text lives when the project ships it. |
| Used in | Real file paths where the work is integrated. |
| Decision | Why it was adopted, adapted, or retired, when that is not obvious. |

Reference version values from their manifest or lockfile instead of copying them. Mark unverified licenses `unknown` rather than guessing. Keep copyright lines intact and do not relicense adapted work.

## Validation

- Every recorded `Used in` path must resolve to a real file; a moved path is drift.
- Validate a project's own register against its schema only if the project already keeps one. Rill's own record is [`register.json`](references/register.json), validated against [`register.schema.json`](references/register.schema.json) by `bun run check`.
- Do not fail a project check merely because a direct dependency has no heritage entry.
