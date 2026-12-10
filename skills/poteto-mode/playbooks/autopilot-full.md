### Autopilot full

1. Establish the outcome, scope, success predicate, and authorized release or merge limits. Split work by independent ownership and dependency order.
2. Use native agents when available. Give each writer a separate checkout and an explicit verification condition. Keep decisions and exact revisions in the issue or PR. Use [Opening a PR](opening-a-pr.md) for verified changes.
3. Independently verify the patch when the host supports delegation, then follow [Babysit](babysit.md) to address checks and actionable findings. Recheck changed heads and invalidate evidence for changed behavior.
4. Use [Shipping](shipping.md) only within existing merge authorization. Report each PR's state, evidence, and remaining approvals.
