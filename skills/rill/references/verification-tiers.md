# Verification tiers

Use the cheapest check that catches the defect where it can arise. Increase scope for changed boundaries, public contracts, weak coverage, or integrated risk; repository-required checks always apply.

| Scope | Evidence |
| --- | --- |
| Save and commit | EditorConfig and project formatter; staged-only format/lint; Conventional Commit message check |
| While editing | Focused format, lint, type check, and behavior tests |
| Affected scope | Affected builds and integration tests, architecture/dead-code checks, contract and generated-artifact drift, and configured static/security rules |
| Repository | Combined checks and production build for integration candidates or cross-cutting/high-risk work |
| Material UI journey | Playwright on the production build, covering success, relevant failures, recovery, and accessibility |

Use native parent/child relationships, not labels or issue numbers. A child verifies its behavior and affected dependencies; a parent verifies the combined interfaces. Escalate an unapproved change to a shared contract to its decision owner. Reuse evidence only for the candidate and scope it actually covers. Record commands, revision, artifacts, failures, skips, and why CI was needed. Distinguish automation, agent browser checks, Owner acceptance, and real-user testing.

Verify static rules against a true positive and a legitimate negative. A missing scanner, failed invocation, unaccounted partial parse/skip, or empty intended scan is not a pass. Static rules do not replace real behavior tests or independent review. Do not bypass failing hooks; use the project's native hook manager (such as Lefthook) and Commitlint where appropriate. Do not restage unstaged hunks; keep pre-push focused rather than duplicating full CI.

For required browser evidence, reuse a compatible installed browser and its cache, or use CI when local execution cannot produce equivalent evidence. Do not make browser tests unconditional for non-UI tasks or skip explicit journey acceptance.
