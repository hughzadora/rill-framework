---
name: rill-heritage
description: Maintain a concise, schema-validated record of the upstream tools, ideas, standards, and people a project builds on, why they matter, and how they are integrated. Use on project creation or migration, when adopting or changing a dependency or design idea, and during maintenance.
---

# Heritage

Every Rill-driven project records its lineage: the tools, ideas, standards, and people it builds on, why they matter, and where they are actually integrated. The record is part of the project's own documentation, not a second legal-notices file and not a version inventory.

Apply the [shared philosophy](../rill/SKILL.md#the-philosophy), especially the stewardship extension. Use [contracts](../rill/references/contracts.md) for the register's schema and drift rules.

## When to invoke

- Creating a project or migrating an existing one.
- Adopting, adapting, or dropping a dependency, tool, standard, or design idea.
- A meaningful architecture change that changes what the project builds on.
- Maintenance that notices a missing, stale, or unknown entry.

A small project keeps the same record with fewer entries. Proportionate depth, same floor.

## Discover actual lineage

Find what the project really uses from evidence, not memory:

- Manifests, lockfiles, and workspace configuration for direct dependencies and their declared versions.
- Tool pins: `mise.toml`, `.tool-versions`, `packageManager`, CI action pins, container images.
- Imports and configuration that show which packages are actually used and how.
- CI workflows, scripts, and hooks for tools that run the build and checks.
- Documentation, notices, comments, and recorded decisions for adapted ideas, standards, and inspiration.
- The project's own licenses and third-party notices for legal provenance.

Record direct adoption, adaptation, and inspiration separately. A dependency installed but never used is a finding, not lineage. A design idea taken from an article or another project without a package is still lineage when it shaped a decision.

## Separate facts from proposals and unknowns

- **Fact:** a manifest entry, an import, a license file, or a recorded decision.
- **Proposal:** an upstream idea worth adopting but not yet approved. Mark it `evaluating`; never promote it to a requirement.
- **Unknown:** a source you cannot verify (no revision, unclear license, lost link). Mark it `unknown` and say what is missing. Do not guess a license or a version.

## Keep one register

Maintain one register in the project's existing documentation and contract conventions. Rill's own register is [`register.json`](references/register.json), validated against [`register.schema.json`](references/register.schema.json) by `bun run check`. A consuming project keeps its register in its documentation system — for example `docs/heritage.json` with a schema — and validates it in its own check.

Each entry records:

| Field | Meaning |
| --- | --- |
| `id` | Stable lowercase identifier, unique in the register. |
| `name` | The tool, idea, standard, or person. |
| `category` | `tool`, `idea`, `standard`, `person`, `dataset`, or `asset`. |
| `relation` | `direct`, `adapted`, `inspired`, `evaluated`, `rejected`, or `superseded`. |
| `status` | `active`, `evaluating`, `retired`, or `unknown`. |
| `purpose` | Why the project builds on it, in one sentence. |
| `source` | Authoritative URL, the revision reviewed when available, and the retrieval date. |
| `license` | SPDX identifier (or `unknown` when unverified) and the notice location when the project ships the work. |
| `integration` | Real file paths where it is used, never a directory or "the codebase". Required for `direct`, `adapted`, and `inspired` entries; an `evaluated` or `rejected` idea may record none. |
| `version_source` | Where the version is owned (manifest, lockfile, tool pin), by reference, not a copied value. Required for every entry. |
| `follow_up` | Maintenance note: upgrade path, deprecation, or recheck date. Required for every entry. |
| `decided` | Date of an `evaluating`, `rejected`, or `superseded` decision. Required for those relations. |

Do not duplicate version values, transitive dependency inventories, or legal notice text. Reference the owner of the version and the notice file. Keep an `evaluated`, `rejected`, or `superseded` entry when the decision explains current choices; drop it only when it explains nothing.

## Preserve licenses and authorship

- Keep the upstream license text or a notice reference for anything the project ships or adapts.
- Keep copyright lines intact. Do not relicense adapted work.
- When the project's code is a fork or a substantial adaptation, say so and link the upstream revision.
- Do not auto-install, fork, or vendor a dependency merely to satisfy the register, and do not disclose private project details in a public register.

## Validate and keep current

- Validate the register against its schema in the project's normal check. Invalid entries fail the check.
- Cross-check active entries against actual manifests, imports, and configuration. A direct dependency with no entry is missing lineage. An entry whose `version_source` names a manifest that no longer contains it is stale.
- Every `integration` path must resolve; a moved or deleted path is drift.
- Recheck when a dependency, tool pin, or adopted idea changes, and when maintenance finds a stale link or revision.
- Record the check's command and result in the issue, and link the register revision.

## Checklist

- [ ] Lineage was discovered from manifests, lockfiles, pins, imports, config, CI, docs, and notices.
- [ ] Direct adoption, adaptation, inspiration, and unadopted ideas are distinguished.
- [ ] One register exists in the project's existing documentation system and validates against a schema.
- [ ] Every entry has a real integration path and an authoritative source with a revision where available.
- [ ] Licenses and authorship are preserved; version values and legal notices are referenced, not copied.
- [ ] Evaluated, rejected, and superseded decisions are retained when they explain current choices.
- [ ] Unknown details are marked unknown with what is missing.
- [ ] The register was validated against actual dependencies and integration points.
