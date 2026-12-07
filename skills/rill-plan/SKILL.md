---
name: rill-plan
description: Resolve consequential feasibility questions, define executable contracts, and obtain approval of actual HTML for material UI changes. Use after product intent and structure are settled and before implementation.
---

# Plan

Apply the [shared philosophy](../rill/SKILL.md#the-philosophy) at this stage. Foundational thinking, boundary and type-system discipline, and exhaust-the-design-space decide contracts and the design; laziness and subtract-before-you-add keep the plan minimal.

Start from the confirmed intent, acceptance, and approved product blueprint where applicable. Reopen settled choices only when new evidence invalidates them.

## Prototype only to answer a question

Name the consequential uncertainty first. Inspect prior art and compare materially distinct approaches only when they exist. Use the lightest working spike in an isolated scratch location, such as standalone HTML for an interaction or an executable spike for behavior. Label it disposable; do not build production abstractions or scaffolding. Exercise the behavior that answers the question. Record the observation, tradeoff, and recommendation in the issue, then discard the spike or retain it outside production as evidence. Do not promote it to production by default. When no consequential uncertainty exists, record why a prototype is not needed.

## Define the contracts

Use [contracts](../rill/references/contracts.md) to settle interfaces, schema-owned data shapes, state ownership, invariants, errors, recovery, and compatibility before coding. Name one authority per contract, define or link the executable schema first, and derive types and boundary tests from it. Use the smallest representation that matches the real boundary: an executable schema for runtime input, a shared interface description for real HTTP interfaces, the migration or ORM schema for persistence, and the project's frontmatter schema for documentation metadata. When the change adds or moves a canonical source, generated artifact, or external dependency, record it in the project's [source-of-truth map](../rill/references/contracts.md#source-of-truth-map). When it adopts, adapts, or drops a dependency, tool, standard, or design idea, update the [heritage register](../rill-heritage/SKILL.md) with the source, license, revision, and real integration. Use [rill-documentation](../rill-documentation/SKILL.md) if an accepted contract, behavior, or architecture boundary changes. Do not duplicate schemas in prose or create a parallel plan tree. For non-visual work, record the agreed interface and behavior in the issue with links to the contracts and mark HTML design N/A.

## Get actual HTML reviewed for material UI work

Inspect the existing interface and design system. Follow the applicable [UI standards and visual directions](../rill/references/engineering-standards.md#optional-web-and-ui). Create a locally runnable HTML design using the real components or visual equivalents, outside the production bundle. Show real content hierarchy, responsive layouts, interactions, and relevant loading, empty, error, and recovery states. Mark placeholders. Render it at representative desktop and mobile sizes and check keyboard access, focus, contrast, overflow, and reduced motion.

Present the HTML and material product choices for Owner review. Record actual approval of the current HTML or an explicit Owner override. Silence, a screenshot alone, or agent inspection is not approval. Do not implement affected production UI while the gate is pending. Remove the design artifact after implementation unless deliberately retained outside the production bundle.

## Exit

Material uncertainties are resolved, the applicable contracts are reviewable, and any required HTML decision is recorded. Hand the approved inputs, evidence links, and explicit N/A reasons to [Tasks](../rill-tasks/SKILL.md).
