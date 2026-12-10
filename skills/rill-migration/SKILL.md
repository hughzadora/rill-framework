---
name: rill-migration
description: Replace an existing architecture cleanly after scope, retained behavior, and recovery points are understood. Use for product or major architecture replacement.
---

# Migration

Migration means replacement. Inventory valuable behavior, user data, integrations, contracts, assets, pipelines, runtime constraints, security boundaries, and recovery behavior. Rebuild retained behavior on the target architecture, then remove the old architecture and implementation.

Do not preserve compatibility shims, deprecated wrappers, fallback aliases, dual schemas, parallel implementations, legacy configuration paths, or transitional architecture. Delete superseded instructions, documentation, code, and references in the same migration. Do not archive the retired design as a second source of truth.

Retaining user data or valuable behavior does not authorize retaining the old implementation. Conversely, removing obsolete execution machinery does not retire independent Owner policy, engineering standards, or capabilities that still serve the target architecture. External data deletion or service changes still require explicit authorization. A verified rollback tag may preserve a recovery point but must never become a runtime compatibility path.

Before destructive local work, record the source commit and verify a unique annotated rollback tag resolves to it. Inventory and disposition evidence belongs in the existing issue. Validate retained behavior, contracts, security, operations, and recovery on the real candidate.
