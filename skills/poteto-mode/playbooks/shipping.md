### Shipping

1. For each PR, verify the checked-out head on the real artifact and obtain an independent verdict when delegation is available. Recheck the patch and rerun required checks after changes.
2. Read the PR base, head, and required checks through GitHub. Stop for unresolved protection, failed checks, changed patches, or missing authorization.
3. When authorized to merge, land dependencies first. Confirm GitHub reports each PR merged into its intended target before retargeting dependent branches. Reverify after retargeting or updating a branch. Use [Babysit](babysit.md) while checks are pending.
4. Report actual merges and remaining gates. Queue entry and auto-merge requests are pending states.
