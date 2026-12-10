### Worktree cleanup

1. Inventory repository worktrees with `git worktree list --porcelain`. Check each candidate's status, branch, and merge or PR state. Preserve active sessions, detached unmerged commits, untracked files, and ignored data.
2. Remove only task-owned, clean, merged worktrees within the requested scope, using `git worktree remove` without force. Verify that the branch is merged before deleting a local ref with `git branch -d`.
3. Report what was reclaimed and why each remaining candidate was kept. Obtain authorization before deleting data outside the task's worktrees.
