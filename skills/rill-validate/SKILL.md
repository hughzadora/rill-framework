---
name: rill-validate
description: Verify the actual candidate, regressions, and applicable user gates in an active Rill session.
disable-model-invocation: true
---

# Validate

- Select [verification tiers](../rill/references/verification-tiers.md) from scope, risk, and approved acceptance. Exercise success, invalid inputs, failure, and recovery on the built artifact with isolated fixtures. Resolve root causes within scope and obtain a new Owner decision if the product contract must change.
- Remove confirmed prototype residue, dead code, duplication, and obsolete dependencies while retaining existing protections. Re-run affected checks and update owning docs and contracts.
- For material UI, compare the running artifact with approved HTML across representative desktop and mobile sizes. Exercise focus, keyboard use, contrast, reduced motion, and relevant states. Obtain actual human inspection for substantial user-facing work. When representative user testing applies, record real task attempts, confusion, errors, and recovery. Required human gates stay pending until verified.
- Review the final diff and verify its exact candidate against the intended base. Obtain independent review for consequential work. Resolve actionable findings and rerun affected checks. Record the candidate SHA, commands, results, artifact and human evidence, and remaining limitations in the existing issue or PR.
