---
name: rill-documentation
description: Maintain one validated Markdown documentation system with YAML frontmatter, explicit document states, a deterministic index, archive, and supersession. Use when creating or changing project documentation, product or architecture decisions, or Mermaid diagrams.
---

# Documentation lifecycle

Apply the [shared philosophy](../rill/SKILL.md#the-philosophy) here. Minimize reader load, encode lessons in structure, and keep upstream lineage accurate; a document that duplicates another authority adds load rather than clarity.

Maintain one Markdown documentation system per project. Markdown files with shared YAML frontmatter are the only maintained document format; do not add a second specification tree, a separate diagrams directory, or a Markdown task tracker that duplicates GitHub Issue status. Adopt only the document types a project needs.

## Ownership

- Keep product requirements, product structure, and product diagrams in the same authoritative product document. Mermaid diagrams are fenced blocks in the Markdown document that owns the content; do not maintain `.mmd` files or a parallel diagram document tree.
- Keep the executable or schema definition authoritative for contracts. Reference Zod, JSON Schema, OpenAPI, Drizzle, or the project's equivalent schema rather than restating fields in prose that can drift.
- Keep durable phase, approval, and delivery state in the GitHub issue. Documents explain decisions and contracts; they do not mirror issue workflow status.

## Frontmatter schema

Every maintained document under `docs/` carries YAML frontmatter validated against one shared JSON Schema. The project may add fields, but the shared minimum is:

| Field | Meaning |
| --- | --- |
| `schema_version` | Version of the frontmatter schema, as an integer. |
| `id` | Stable, unique, lowercase identifier such as `product` or `architecture`; never reuse a retired ID. |
| `type` | Document kind, for example `product`, `architecture`, `decision`, or `guide`. |
| `title` | Human-readable document title. |
| `status` | `draft`, `active`, or `archived`. |
| `created` and `updated` | ISO `YYYY-MM-DD` dates; `updated` changes when the content changes materially. |
| `supersedes` and `superseded_by` | Optional document IDs recording replacement direction; never silently rewrite an accepted decision that materially changed. |

Use the project's existing validator and the smallest maintained YAML/schema dependency. Do not hand-roll a parser or add a second schema system when the stack already provides one. An executable JSON Schema is the contract; this table is a readable summary, not a duplicate definition.

## States and locations

- **Draft:** work in progress that must not be treated as an approved requirement. Keep it in `docs/` only if the project wants it discoverable; exclude it from default agent context and from `docs/index.md`.
- **Active:** current authoritative guidance. Active documents appear in `docs/index.md`.
- **Archived:** no longer current. Archived documents move under `docs/archive/` and are excluded from the default active index and default agent reading. Archive only after preserving inbound links and recording its replacement in `superseded_by` when one exists.

A document's `status` and its location must agree: only `archived` documents live under `docs/archive/`, and archived documents do not live elsewhere. Drafts and active documents may live anywhere else under `docs/`. Set both `supersedes` and `superseded_by` on a superseding pair so the relationship is discoverable in both directions; the validator rejects a one-sided link.

## Index and validation

`docs/index.md` is the entry point to active documents. It is a generated or validated file, not a maintained document: it carries no frontmatter and is not itself indexed. Generate or validate it deterministically from frontmatter so it cannot silently drift; do not hand-maintain an index that duplicates the files. Order entries by `type`, then `id`, both ascending, so the expected order is unambiguous. The check must read only the documentation tree, not unrelated source.

The validation command is part of the project's normal checks and must fail on:

- Missing, malformed, or schema-invalid frontmatter.
- Duplicate or reused IDs, including a reused ID recorded in the ID registry described below.
- Invalid `status` values or a status/location mismatch.
- Broken or one-sided `supersedes` or `superseded_by` references.
- A stale, missing, or incorrectly ordered index entry.
- Archived documents listed as active, or active documents missing from the index; draft documents listed in the index.

Retired IDs must stay detectable after a document leaves the active tree. Keep them in one generated or committed ID registry that the check reads, such as an `id` list in the schema file or a `docs/archive/` history file; a deleted document's ID stays reserved there. The check reads the documentation tree plus that registry, and still nothing else.

## Reading and change propagation

Read `docs/index.md` first, then only the active documents relevant to the task. Read `docs/archive/` only when history, supersession, or an explicit decision record is needed. Never treat an archived document as a current implementation requirement.

When a change alters product behavior, data or API contracts, or architecture boundaries, update the owning Markdown and its embedded Mermaid diagrams in the same change. When the change adds, moves, or removes a canonical source, generated artifact, or external dependency, update the project's [source-of-truth map](../rill/references/contracts.md#source-of-truth-map) in the same change; when it adopts, adapts, or drops a dependency, tool, standard, or idea, update the [heritage register](../rill-heritage/SKILL.md) as well. Update the executable schema as well when it owns the contract; a schema edit does not by itself discharge the obligation to keep the owning prose and diagrams current. A change that touches such behavior but leaves the owning document untouched is a gap, not an acceptable no-op. When an implementation invalidates design evidence, record which earlier verification is stale and rerun the affected checks. Use [Validate](../rill-validate/SKILL.md) for the final check, and do not close the issue while the authoritative document and diagrams still describe the superseded behavior.
