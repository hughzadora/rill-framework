---
name: rill-tasks
description: Turn approved scope into bounded native GitHub issues and verify issue metadata, relationships, linked branches, PRs, and checks using Git and gh. Use before substantial GitHub implementation and for verifying delivery links.
---

# Tasks

Apply the [shared philosophy](../rill/SKILL.md#the-philosophy) at this stage. Sequence work into verifiable units, separate before serializing shared state, and build the lever for repeated operations; keep one writer per branch and the issue as record, not lock.

Start from approved scope, acceptance criteria and applicable contracts from [Plan](../rill-plan/SKILL.md); when resuming, reuse the decisions and existing native issue. Split only genuinely independent or ordered delivery units, each with observable acceptance, and link real dependencies explicitly. Use the GitHub Issue as the task record. Express its type, priority, and workstream through GitHub's native issue metadata — Issue Type and repository Issue Fields — not through labels. Record relationships as native sub-issue and blocked-by/blocking links, and record active work as a linked branch (the issue's Development section), not as a branch name in a comment. Labels are auxiliary classification only (for example area or scope); they never substitute for type, fields, or relationships. Milestones group issues without tracking their individual status. Do not use GitHub Projects (classic or V2), a second tracker, a browser, or a desktop application for routine operations. Use Git and `gh`; do not request Projects access.

## Establish the issue and branch

1. Confirm the repository, target base, current branch, worktrees, and working-tree status. Inspect the issue, open or merged PRs, and existing issue-linked branches before creating anything. Resume recorded work rather than duplicating it. Do not write to a branch or worktree another writer owns; the issue is a record, not a lock.
2. Reuse or create the canonical issue with a searchable title, bounded scope, and observable acceptance criteria. Use `gh issue list`, `gh issue create`, and `gh issue edit`. Apply native metadata when creating or editing: `--type` for the Issue Type and `--milestone` for the milestone. For relationships, use the flag that matches the command: `gh issue create` accepts `--parent`, `--blocked-by`, and `--blocking`; `gh issue edit` accepts `--parent`, `--add-sub-issue`, `--add-blocked-by`, and `--add-blocking`. Set repository Issue Fields (for example priority and workstream) with the GraphQL `setIssueFieldValue` mutation described below; labels are auxiliary only. If a release or a paired repository has its own issue, cross-link it and record the native relationship instead of treating it as the canonical issue for this change.
3. Verify the branch is linked before starting substantial implementation. From a clean checkout of the task repository, use the native commands below. Reuse a suitable existing branch shown by `--list`; if the host, permissions, or remote state prevents verifying the link, report the blocker instead of substituting a branch name or a comment for a GitHub relationship.

```sh
gh issue develop "$issue" -R "$repo" --list
# If no task branch exists, use the confirmed base and requested branch name:
gh issue develop "$issue" -R "$repo" --base "$base" --name "$branch" --checkout
gh issue develop "$issue" -R "$repo" --list
git status --short --branch
```

### Native metadata and relationships

Read the repository's available Issue Types and Issue Fields before writing, because IDs are repository-scoped and can change. Never assume an option ID from another repository or an earlier session.

```sh
gh api graphql -f query='query($owner:String!,$name:String!){
  repository(owner:$owner,name:$name){
    issueTypes(first:20){nodes{id name isEnabled}}
    issueFields(first:20){nodes{__typename ... on IssueFieldSingleSelect{id name options{id name}}}}
  }
}' -f owner="${repo%/*}" -f name="${repo#*/}"
```

Set the type and single-select fields. Use the IDs returned by the read above; `setIssueFieldValue` takes one entry per field. The mutations need the issue's node ID, so read it first (`gh api "repos/$repo/issues/$issue" --jq .node_id`).

```sh
gh api graphql -f query='mutation($i:ID!,$t:ID!,$f:ID!,$o:ID!){
  updateIssueIssueType(input:{issueId:$i,issueTypeId:$t}){issue{number issueType{name}}}
  setIssueFieldValue(input:{issueId:$i,issueFields:[{fieldId:$f,singleSelectOptionId:$o}]}){issue{number}}
}' -f i="$issue_node_id" -f t="$issue_type_id" -f f="$field_id" -f o="$option_id"
```

Prefer the high-level CLI for relationships where it supports them (`--parent`, `--add-sub-issue`, `--add-blocked-by`, `--add-blocking`, with `--remove-*` to correct mistakes). Use the GraphQL mutations `addSubIssue` and `addBlockedBy` only when the CLI cannot express the link. Both sub-issue and blocked-by/blocking links work across repositories; pass an issue URL when the target is in another repository. Create a sub-issue only when a real parent-child hierarchy exists, not merely to pair related work.

Verify by reading the native metadata back, not by reading labels:

```sh
gh issue view "$issue" -R "$repo" --json number,url,title,state,issueType,labels,milestone
gh api graphql -f query='query($o:String!,$r:String!,$n:Int!){
  repository(owner:$o,name:$r){issue(number:$n){
    number issueType{name}
    issueFieldValues(first:10){nodes{__typename ... on IssueFieldSingleSelectValue{field{... on IssueFieldSingleSelect{name}} name}}}
    parent{number} subIssues(first:10){nodes{number}}
    blockedBy(first:10){nodes{number repository{nameWithOwner}}}
    blocking(first:10){nodes{number repository{nameWithOwner}}}
    linkedBranches(first:10){nodes{ref{name}}}
  }}
}' -f o="${repo%/*}" -f r="${repo#*/}" -F n="$issue"
```

An empty `issueType` or missing Issue Field values are gaps to fix, not acceptable defaults. Relationships are not a checklist: record the sub-issue, parent, and blocked-by/blocking links that actually apply, and an independent issue legitimately has none. A missing link that the task does require is a gap.

Once a PR connects, `linkedBranches` may become empty (observed on GitHub in this project, not a documented guarantee), so do not rely on it alone. Establish the Issue → PR link from the issue's `ConnectedEvent`, and confirm the PR targets the intended issue with `closingIssuesReferences` plus the verified head SHA. `ref.associatedPullRequests` only proves a PR uses that branch, not that the issue is linked, so use it as supporting evidence:

```sh
gh api "repos/$repo/issues/$issue/timeline" --paginate --jq '.[] | select(.event=="connected") | {type:.subject.type, number:.subject.number, state:.subject.state}'
gh pr view "$pr" -R "$repo" --json headRefOid,closingIssuesReferences --jq '{head:.headRefOid, closes:[.closingIssuesReferences[].url]}'
```

### Metadata fallback

For repository metadata without a suitable high-level command, use the documented GitHub API via `gh api`. For example, inspect existing milestones or set repository issue metadata only when authorized to make that change. The milestone field takes the repository-local **number**, not a title or global ID. Verify the result with a fresh read; never change repository settings or request a broader token just to make an example run.

```sh
gh api --paginate "repos/$repo/milestones?state=open" --jq '.[] | {number, title}'
gh api --method PATCH "repos/$repo/issues/$issue" -F "milestone=$milestone_number" --jq '.milestone | {number, title}'
gh issue view "$issue" -R "$repo" --json number,url,state,issueType,milestone,labels
```

## Exit

Before [Implement](../rill-implement/SKILL.md), hand off the canonical issue, applicable native metadata and dependencies, verified branch and base, and bounded acceptance. Any required missing issue–branch link remains a blocker, not a prose substitute.

## GitHub operations during delivery

[Deliver](../rill-deliver/SKILL.md) owns the PR readiness and report; use the operations below to open and verify its native links.

- Inspect staged changes and make focused commits that reference the issue, for example `Refs #42` in the commit body (`Refs OWNER/REPO#42` across repositories). Use the recorded candidate and evidence from [Validate](../rill-validate/SKILL.md).
- With authorization, push the issue-linked branch and open a PR against the intended base with `gh pr create`. Use `Closes #42` for a same-repository issue or `Closes OWNER/REPO#42` for a cross-repository issue when the PR should close it. Use a separate keyword for each issue to be closed. GitHub interprets closing keywords in the PR body when the PR targets the repository's default branch. For a non-default target or explicitly deferred closure, record the issue URL, expected closure path, and any missing native link; a text mention alone is not evidence of a closure link. Never change the intended base just to trigger closure.
- Include the candidate SHA, verification actually run, failures or missing checks, and relevant limitations. Compare `headRefOid` with the verified candidate SHA, and compare `closingIssuesReferences` against the canonical issue's URL; an issue number alone is ambiguous across repositories. Confirm the PR is connected in the issue's Development section (issue `ConnectedEvent` or connected PR), not only as a text mention. If the candidate changed, reverify it before delivery. If an expected link is missing, correct and recheck it before claiming the delivery chain is linked.

```sh
gh pr view "$pr" -R "$repo" --json url,state,baseRefName,headRefName,headRefOid,closingIssuesReferences,statusCheckRollup
gh pr checks "$pr" -R "$repo" --required
gh api "repos/$repo/issues/$issue/timeline" --paginate --jq '.[] | select(.event=="connected") | {type:.subject.type, number:.subject.number, state:.subject.state}'
```

### PR metadata

Maintain the PR's own native metadata, not only the issue's. A pull request is not an issue for this purpose: GitHub exposes no Issue Type or Issue Field value on a `PullRequest`, and `gh pr edit` has no `--type` or field flags. Do not invent a label to stand in for them, and do not move type or priority off the linked issue. The applicable PR metadata is the auxiliary label set, milestone, assignees, and reviewers, plus the issue link.

Apply the same auxiliary classification used on the issue (for example `area:*` and `scope:*`), mirror the milestone when the fix belongs to it, and assign or request review only for real ownership — never fill a field just to have a value. Set these when opening the PR or with `gh pr edit`:

```sh
gh pr create -R "$repo" --base "$base" --head "$branch" --title "$pr_title" --body-file "$pr_body" \
  --label "$area_label" --label "$scope_label" --milestone "$milestone" --assignee "$owner" --reviewer "$reviewer"
gh pr edit "$pr" -R "$repo" --add-label "$label" --milestone "$milestone" --add-assignee "$owner" --add-reviewer "$reviewer"
```

Verify the PR metadata with a fresh read and treat an empty value as a gap when the task calls for one:

```sh
gh pr view "$pr" -R "$repo" --json number,url,state,baseRefName,headRefOid,labels,milestone,assignees,reviewRequests,reviewDecision,closingIssuesReferences,statusCheckRollup
```

Distinguish no reviewer requested from a review that was requested and is still pending, and from a review decision that is actually empty. `reviewDecision` being empty is not a pass.

Use the configured rules for the target branch and distinguish passing, pending, failing, and unreported checks. An empty check list or a mergeable PR is not proof that checks passed. Do not bypass required checks or merge without the applicable authorization. When authorized, use the repository's allowed merge method and pass `--match-head-commit "$candidate_sha"` to `gh pr merge` so a changed PR head cannot be merged on stale evidence.

## Verify merge and clean up

- Before marking the task complete, recheck the issue-linked branch, the PR's presence in the issue's Development section, applicable PR closing reference, and final candidate checks. After merge, verify the PR state and merge SHA with `gh pr view "$pr" -R "$repo" --json state,mergeCommit,mergedAt` and confirm the actual issue state with `gh issue view "$issue" -R "$issue_repo" --json url,state,closedAt`. Closed without merge, merged with the issue still open, and merged with the issue closed are different outcomes.
- If the issue is still open, check the recorded closure path. For a non-default target, carry the change through the intended follow-up to the default branch, or, when authorized and all acceptance criteria are met, document the merged PR in the issue and close it with `gh issue close "$issue" -R "$issue_repo" --reason completed`. Recheck the issue state. If closure is deferred, blocked, or not authorized, keep the issue open and record what remains; do not call delivery complete.
- Verify branch and worktree ownership with `git worktree list` and `git status`. Remove only task-owned, merged, clean worktrees and branches with non-forcing Git commands after confirming they contain no unpreserved work. If safe deletion refuses (for example after a squash merge) or ownership is unclear, leave the ref intact and explain why. Preserve the delivery evidence before removing an issue-linked branch.
