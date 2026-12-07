---
name: rill-specify
description: Establish product intent, scope, and observable acceptance, then obtain approval for a diagram-first product blueprint when product structure changes. Use before planning a substantial change whose intent or structure is not yet settled.
---

# Specify

Apply the [shared philosophy](../rill/SKILL.md#the-philosophy) at this stage. Experience first and model the domain shape the brief and blueprint; foundational thinking and redesign from first principles settle structure before it becomes implementation.

## Distill the request

Read the existing issue, relevant docs, code, and decisions. Identify the users, what they are trying to do, what fails or is missing, and why it matters. Separate confirmed user decisions, observed facts, external claims, inferences, and unknowns. Verify facts with tools rather than asking the Owner to repeat them.

Record a short brief in the issue: problem and users, intended outcome, observable acceptance, scope and non-goals, constraints and dependencies, confirmed decisions, and any material open choices. Label proposals as proposals. Do not inflate ideas into requirements or create a separate document for this brief.

Ask only about material choices that the evidence cannot settle. Use the host's native structured question tool for concrete choices, with consequences and a recommendation; otherwise ask one essential question directly. Use [brainstorming](../brainstorming/SKILL.md) for a requested discussion or a real unresolved design choice and [grilling](../grilling/SKILL.md) when explicitly asked to stress-test a decision. Neither reopens settled choices nor authorizes product implementation. Apply the [workflow's Spec Kit rule](../rill-workflow/SKILL.md#sdd-stage-map).

## Model the product

For changes that introduce or alter product structure, use [rill-documentation](../rill-documentation/SKILL.md) and put the blueprint in the authoritative product Markdown. Otherwise record why a blueprint is not applicable.

For an existing codebase, orient with docs, manifests, and tests. Use [local exploration tools](../rill/references/engineering-standards.md#local-execution-and-exploration) as available. AST results describe syntax, not the product; do not pass them off as a product map. No AST tool is needed for a greenfield project.

Lead with the problem, users, and outcome. Embed the Mermaid views that add information: actors and capabilities, main journey including important recovery, key domain states and transitions, or system context. Use product vocabulary, keep views reviewable, and introduce each briefly. Show uncertainties explicitly instead of drawing behavior that was never approved. End with short lists of decisions, unknowns, and Owner approval points. If useful, render a disposable preview from the same source; do not maintain a second diagram artifact.

## Exit

Present the rendered blueprint or its Markdown source. Ask the Owner to approve the current structure. Record the actual response; apply and re-present corrections before counting them as approval. Keep unapproved structure at draft and do not start affected work in Plan, unless explicitly overridden and recorded. On approval, make the authoritative document active using the documentation lifecycle and verify it with the project's checks.

Hand the confirmed brief and approved blueprint (or the reason a blueprint was not needed) to [Plan](../rill-plan/SKILL.md).
