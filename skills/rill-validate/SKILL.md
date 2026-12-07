---
name: rill-validate
description: Run integration and user testing, behavior-preserving cleanup, and second verification in order. Use after first implementation or for the applicable subset when fixing a defect or refactoring without new product scope.
---

# Validate

Apply the [shared philosophy](../rill/SKILL.md#the-philosophy) at this stage. Prove it works, fix root causes, and test behavior not implementation in step 1; cleanup applies subtract-before-you-add and migrate-callers-then-delete; second verification applies explain-the-number, sequence-verifiable-units, and guard-the-context-window.

For substantial work start from Implement's working candidate and the approved acceptance. Work through these steps in order; on resume, pick up at the first unfinished applicable step. For standalone maintenance, establish the failing behavior or current behavior baseline and use the smallest applicable subset.

## 1. Integration and user testing

Prove it works on the real surface, not a proxy; when a check fails, suspect the observation before the system. Exercise observable success, invalid input, failure, and recovery across real boundaries using the built artifact or real integration surface, with realistic fixtures isolated from production. Add or update integration checks for the approved acceptance. Apply the [verification tiers](../rill/references/verification-tiers.md) for scope, browser triggers, compatible cache, and fallback. Agent-operated browser walkthroughs and automation are engineering evidence, not user tests.

Where applicable and participants are available, ask actual representative users to attempt realistic tasks without coaching. Record observed completion, confusion, errors, and recovery. A screenshot, simulated user, or Owner inspection is not automatically a representative user study. If users are unavailable, record `user testing not run`, prepare a short task script, and continue safe cleanup if other integration criteria pass. An explicit user-testing requirement stays pending and blocks final acceptance and PR handoff.

Fix integration defects inside the approved scope. If the contract must change, return to the affected stage for the needed decision and invalidate the affected evidence. Capture results and user-test status before starting cleanup.

## 2. Cleanup

Subtract before adding, and migrate callers then delete the old API in one wave. Preserve integration-tested behavior and existing test protection. Characterize uncovered behavior where necessary. Regression protection is risk-adapted: keep and extend coverage in proportion to the change's blast radius, so a wider change gets more protection, never less. Remove confirmed prototype residue, dead code, unused dependencies, needless wrappers, or duplicated logic. Simplify names, boundaries, and state ownership. Follow the [architecture and dead-code guidance](../rill/references/architecture-and-dead-code.md) before removing static findings. Add rationale comments only for non-obvious invariants or constraints and focused unit tests for edge cases, invalid states, and regressions through public behavior. Record why unit tests are N/A when there is no independently testable logic. Keep integration coverage and run relevant tests after each cleanup unit. Keep behavior changes separate from cleanup.

## 3. Second verification and inspection

Sequence the checks as verifiable units; explain any measured number with its noise floor and limiter. Verify the exact committed candidate against its intended base. Select checks using the [verification tiers](../rill/references/verification-tiers.md), including required checks. Inspect the complete diff for scope, regressions, suppressions, unsafe boundaries, concurrency, secret and license changes, unnecessary complexity, and weak assertions. For changed behavior, data/API contracts, or architecture boundaries, verify the owning Markdown, embedded diagrams, contract, and index using [rill-documentation](../rill-documentation/SKILL.md).

Inspect the actual affected artifact. For material UI, inspect the running artifact at representative desktop and mobile sizes against approved HTML, including keyboard/focus, reduced motion, relevant states and recovery. Have a human inspect the actual running artifact for substantial user-facing work; agent screenshots or automated checks do not satisfy it. For non-UI work state why human UI inspection is N/A. For consequential work obtain a fresh independent review of the actual diff and behavior where available; disclose when no independent reviewer is available. Fix actionable findings and rerun invalidated checks on the final head.

## Exit

Record the final SHA, issue scope, checks run/reused/not run and why, evidence revision, actual artifact and browser results where applicable, review, human inspection, and user-test status. Checks that can only start after PR creation stay pending until observed. Hand off to [Deliver](../rill-deliver/SKILL.md) only when all applicable pre-PR checks and required real human or user gates are satisfied and findings are resolved or explicitly accepted. Do not treat disclosure of a missing gate as acceptance.
