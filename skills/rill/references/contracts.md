# Contracts and canonical sources

A contract is the agreed shape, meaning, and behavior of an interface between parts of a system, or between the system and its users. Define it before the production logic that depends on it, and keep exactly one authoritative source for it.

Contract-first is how Rill applies foundational thinking, boundary discipline, and type-system discipline at a real boundary. It is a practice, not a fourth extension: the philosophy, its three extensions, and their counts are fixed in [rill](../SKILL.md).

## Contract-first

Settle these before writing the affected logic:

- **Data shapes and invariants:** what is required, what is optional, what ranges and formats are legal.
- **Interfaces:** request and response, arguments and returns, events, commands, configuration, persisted records.
- **States and transitions:** which states exist, which transitions are legal, and which are impossible.
- **Errors and recovery:** the error types callers branch on, what is retryable, and how the system returns to a known state.
- **Compatibility:** what may change without breaking a consumer, and how a breaking change is announced and migrated.

If the shape is still unclear, that is a Plan problem, not an Implement problem. Do not encode an unresolved contract in scattered conditionals.

## One authority per contract

Choose the representation the runtime or toolchain can actually execute, and make every other representation derive from or validate against it. The kind of boundary decides the kind of authority; [engineering standards](engineering-standards.md) names the preferred tool for each.

| Boundary kind | Authority |
| --- | --- |
| Runtime input crossing into the program (CLI arguments, config, environment, request body, queue message, file) | An executable schema at the boundary; derive the language types from it |
| An interface other teams or systems consume over the network | A shared interface description (OpenAPI or equivalent); generate or validate both sides against it |
| Data another language or tool reads | A portable schema (JSON Schema or the project's existing schema language) |
| Persisted data | The migration or ORM schema, plus its generated types |
| Markdown document metadata | The project's frontmatter JSON Schema |
| Repository, distribution, or portal metadata | One small canonical file validated by its own schema |

Rules:

- One shape has one authority. Do not restate fields in prose that can drift, hand-write a parallel interface beside a schema, or keep two schemas that must agree.
- Derive or validate every other representation from the authority. If a generated file exists, its generator or a drift check belongs to the normal checks.
- A schema is not a demand for HTTP, a database, code generation, or a schema per function. Use the smallest representation that matches the real boundary.
- A small project still defines the contracts it actually has. It does not add infrastructure it does not need.

## Boundaries and negative cases

- Parse raw input at the boundary and pass typed, validated values inward. Inside the boundary, trust the types: no re-validation and no redundant nil checks.
- Keep business logic in pure functions with no transport or framework types. The shell that parses input and performs I/O stays thin.
- Test the boundary with valid input, invalid input, missing fields, wrong types, and out-of-range values. A schema that accepts everything proves nothing.
- Pair a "never happens" claim with a case where it does happen, and assert the error type callers branch on rather than a message string.

## Drift detection

Derived artifacts go stale silently unless a check fails on them:

- Generated indexes, type declarations, clients, manifests, and validated copies are regenerated or compared in the normal check command.
- A stale generated file fails the check; do not hand-edit it to match.
- A canonical change invalidates its consumers and their tests. Update or explicitly invalidate them in the same change.
- Validation runs in the project's native task and is required where the repository requires checks. A passing check on clean inputs is not proof that it rejects a defect; demonstrate the rejection with a failing case.

## Compatibility

- Decide and record whether a contract change is compatible, additive, or breaking.
- A breaking change follows the project's versioning policy and migration path. Do not silently preserve a legacy contract unless the Owner approved it; do not silently break an external consumer either.
- When a contract is replaced, migrate its consumers and remove the old representation in the same approved change.

## Source-of-truth map

A project keeps one discoverable map so a fresh agent or maintainer can find the authority for a behavior and the places a change affects. Put it in the project's existing documentation system — the docs index, a maintained guide, or the README section that already owns architecture — rather than creating a second catalog.

Each row records:

| Field | Meaning |
| --- | --- |
| Artifact | The canonical source or the generated/derived file. |
| Kind | Contract, product document, generated file, vendored asset, test or evidence, external state. |
| Authority | What owns the truth: the schema, the generator, the upstream project, or the external system. |
| Consumers | The code, packages, docs, checks, or external systems that read it. |
| Change impact | What must be updated or invalidated when the authority changes. |
| Validation | The command or check that proves it is current, or why no executable check applies. |

Discover the map from evidence, not assumption: manifests and lockfiles, imports and exports, config and CI, generated-file headers, vendored notices, and recorded decisions. Mark unknown or external state explicitly. The map describes ownership and impact; it does not duplicate version values, dependency inventories, legal notices, or product requirements.

Keep the map current when a canonical source, generator, consumer, or external dependency changes. A map that is not updated is itself drift.

## Checklist

- [ ] The contract's shape, invariants, states, errors, and compatibility are defined before the affected logic.
- [ ] Exactly one authority exists for each contract; other representations derive from or validate against it.
- [ ] Input is parsed at the real boundary; internal code trusts the types.
- [ ] Negative and invalid-input cases are tested, not only the happy path.
- [ ] Generated and derived artifacts are checked for drift in the normal check command.
- [ ] A canonical change updates or invalidates its consumers and their tests.
- [ ] The source-of-truth map names the authority, consumers, impact, and validation for each artifact.
- [ ] No unnecessary HTTP, persistence, codegen, or per-function schema was added.
