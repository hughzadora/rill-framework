# Contracts and canonical sources

Before changing a real boundary, settle its shape, invariants, states and transitions, errors, recovery, and compatibility. Parse external input once at the boundary and keep domain logic independent of transport and validation libraries.

Give each contract one executable authority: an input schema for CLI/config/request data; OpenAPI or the project's interface description for an HTTP API; a portable schema for cross-tool data; migrations or the ORM schema for persisted data. Derive or validate types, clients, docs, and artifacts against that authority. Do not add a schema per function or introduce infrastructure just to express a contract.

Prove valid behavior, rejection of malformed or out-of-range input, structured failures, and applicable recovery. Run generation or drift checks through the project's native checks. Trace a changed authority to actual consumers and affected evidence; update or explicitly invalidate them in the same change. Make ownership discoverable through the existing project surfaces, not a second catalog of duplicated fields.

Distinguish additive and breaking changes; use the project's contract comparison checks where they exist (for example `rill-quality contracts` for OpenAPI). Do not silently break consumers or quietly retain a compatibility path. Coordinate breaking changes with consumers and use [clean-slate migration](../../rill-migration/SKILL.md) when replacement is approved.
