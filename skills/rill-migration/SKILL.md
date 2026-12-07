---
name: rill-migration
description: Establish inventory, Owner-approved dispositions, and rollback readiness before an existing product is replaced or substantially restructured. Use with the Rill workflow to verify the migration and recovery results.
---

# Existing project migration

Apply the [shared philosophy](../rill/SKILL.md#the-philosophy) at this stage. Outcome-oriented execution, redesign from first principles, and separate-before-serializing decide dispositions and rollback; the invariant quality floor applies before, during, and after the migration.

Use this skill when the request replaces or substantially restructures an existing product. Inventory and approve the migration boundary before normal work. The [Rill workflow](../rill-workflow/SKILL.md) owns the actual implementation and validation stages.

## 1. Establish the current state

Read the existing GitHub issue, repository guidance, current branch and worktree state, and the exact source commit. Identify the product Owner and the migration target. Do not infer target behavior or retirement decisions from the target template.

Inventory the current product before proposing replacement:

- User-visible behavior, workflows, integrations, and known constraints.
- Applications, packages, module boundaries, dependency graph, and cycles.
- The existing [architecture and dead-code checks](../rill/references/architecture-and-dead-code.md), and the boundary/cycle baseline. If there is no configured tool, document observed boundaries without adding one solely for inventory.
- Dependencies, language/runtime versions, build and test commands, and existing project-specific checks.
- Upstream lineage: licenses, notices, pinned revisions, and how dependencies and adapted ideas are integrated; the [heritage register](../rill-heritage/SKILL.md) carries the durable record.
- Data stores, schemas, migrations, persistence, backup/restore, and data ownership.
- Assets, content, environment configuration, secrets references, and generated files.
- Independent CI/release/deployment pipelines, hosting, runtime, domains, and operational requirements.
- Existing architecture, security boundaries, external contracts, and known failure/recovery behavior.

Separate observed facts from assumptions and unknowns. Link evidence in the existing GitHub issue; do not create a second workflow tracker.

## 2. Obtain an explicit migration decision

Present the inventory and a concrete disposition table to the Owner. Every product behavior, data set, integration, asset group, pipeline, and runtime constraint in scope must be marked **retain**, **replace**, or **retire**, with unresolved items left as blockers. Record the Owner's actual decision in the issue. Do not treat silence, an issue description, or a target template as approval.

Do not implement destructive replacement, remove data or pipelines, or discard legacy behavior while any material disposition is unresolved. Do not add compatibility layers or preserve a parallel legacy application unless the Owner explicitly approves that choice.

## 3. Protect the exact rollback point

Before destructive migration, confirm the source worktree is clean and record its exact commit. Create a unique annotated rollback tag that points to that commit, for example `rollback/migration-<issue>-<short-sha>`. Never move or overwrite an existing tag. If the name already exists, inspect it and choose a new unique name.

Verify the tag resolves to the exact recorded source commit with `git rev-parse <tag>^{}` and record both values in the issue. Stop before destructive work if the tag cannot be created and verified. A rollback tag is a recovery reference, not approval to delete external data or services.

## 4. Hand off and verify

When inventory, explicit dispositions, and any required rollback tag are verified, record those prerequisites and hand off to [rill-workflow](../rill-workflow/SKILL.md#record-invoke-and-resume). Record readiness separately from implementation and validation so the router can enter the first incomplete stage without repeating a current inventory. Applicable Specify and Plan gates still apply before implementing affected behavior.

Implement only approved dispositions. Keep data and service operations within scope; retain independent pipelines or contracts only as approved. In Validate, exercise the migrated behavior and operational, data, and recovery paths using authorized fixtures or environments. Compare resulting boundaries and cycles with the baseline. Record commands, results, tested commit, and limitations in the existing issue. Readiness to begin is not proof the migration itself is complete.
