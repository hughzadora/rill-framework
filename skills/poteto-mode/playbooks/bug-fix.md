### Bug fix

**Own the task. Find the cause, change it, and prove the original failure is fixed.**

1. Reproduce the defect on the matching surface. If direct reproduction is impossible, synthesize a trigger or instrument the relevant path until the mechanism is observable.
2. Trace the affected subsystem and compare plausible causes using evidence. Use the `why` skill for regression history. Do not add guards for hypothetical states.
3. If the fix crosses a function boundary, use `architect` to settle the data shape and ownership first. Implement the smallest change justified by the reproduction.
4. Verify on the same surface. The original reproduction must pass.
5. Keep a failing behavior test where there is a cheap local path, then the fix. Do not weaken or skip existing assertions.
6. Run Opening a PR.

**Report:** the defect, root cause, fix, and verbatim failing-then-passing evidence.
