# Versioning and changelog

Use versioning to identify a software artifact, independently from issue phase or commit count. Apply this skill when a change produces a versioned application or package and a release/version decision is part of the requested delivery. Do not impose a release process on trivial changes or projects that do not version artifacts.

## 1. Identify the version stream and source

For each independently versioned application or package, identify one authoritative version source, such as its package manifest or project metadata. Read the current version and release history from the target branch. Do not infer a bump from issue number, commit count, development phase, or PR title.

In a monorepo, give each independently versioned component its own authoritative source and tag namespace. For example, `web/v1.2.3` and `ui/v1.2.3` can refer to separate version streams without collision. Use a single unprefixed `v1.2.3` only when the repository truly versions one release unit.

## 2. Select the SemVer change

Apply the project's declared compatibility contract and SemVer rules:

- **Major:** incompatible public API or behavior change for the versioned artifact.
- **Minor:** backward-compatible public functionality.
- **Patch:** backward-compatible fixes and maintenance with no new public capability.

For a `0.y.z` project, follow its documented pre-1.0 policy. If none exists, state the proposed interpretation in the issue/PR: `0.y+1.0` for backward-compatible new functionality and `0.y.z+1` for fixes; reserve a major `1.0.0` transition for an explicitly approved stability commitment or breaking migration. Do not silently impose this interpretation when the project already defines another policy.

For each affected component, record the current version, proposed version, compatibility impact, and rationale. If the change does not affect a separately versioned artifact, record versioning as N/A with a concrete reason.

### The Framework's unified release

The Framework releases one version for the whole bundle: the Skills, the compiler package, its schemas and templates, and the quality rules. `plugin.json` is the only authority; every other manifest mirrors it and is checked against it.

The bump is decided by what the release actually contains, not by the commit type alone:

- A change that reaches no consumer — documentation, workflows, the repository's own scripts — produces no version. A merge that touches nothing released is skipped.
- A commit's type only classifies the release when that commit's own diff reaches released content. A `docs:` commit that quotes `BREAKING CHANGE:` in prose does not force a major bump; a `feat` that only touches `scripts/` is not a feature release.
- A released change that breaks a published contract bumps MAJOR, or MINOR before `1.0.0` where SemVer prescribes `0.y+1.0`. A breaking change is marked by the `!` marker on the subject or a `BREAKING CHANGE:` footer in the body.
- A backward-compatible new capability bumps MINOR.
- Everything else that reaches a consumer bumps PATCH.

Routine releases increment PATCH by exactly one: `0.1.7` → `0.1.8` → `0.1.9` → `0.1.10`. PATCH is a plain integer and is never zero-padded, so `0.1.10` sorts above `0.1.9` to every SemVer comparator. PATCH resets to `0` only when MINOR or MAJOR advances, so a project that ships routine changes keeps one long PATCH line instead of inventing MINOR bumps to reset it.

A release is three observable states — version committed, tag created, GitHub Release published — and the automation derives its next step from what already exists, so an interrupted run finishes the missing step instead of repeating a completed one or refusing forever:

- A release commit at HEAD with no tag is tagged, not bumped again.
- A version committed on `main` whose release commit is in range but whose tag is missing is tagged at that release commit, even after later commits landed.
- A tag whose GitHub Release is missing is published before any newer version is allocated, so a tagged release is never abandoned.
- The first release needs no version commit: the committed version is tagged as-is.

A committed version that no release commit accounts for was edited by hand and is refused.

The policy is implemented in `scripts/release/version.ts` and the resume/refusal decisions in `scripts/release/plan.ts`, both exercised by their `.test.ts` siblings. Change the policy there, not in prose alone.

## 3. Prepare the changelog

Update the component's concise `CHANGELOG.md` before opening the PR when the project keeps a changelog. Add one user-visible entry under `Unreleased` or the project's existing next-release section. Describe outcomes and compatibility impact, not internal file-by-file implementation. Do not duplicate the PR body. Mention migrations or required operator action explicitly.

If the project has no changelog policy, do not add a changelog solely to satisfy this skill; record the decision and follow the existing release notes convention.

## 4. Prepare, review, and tag

Version metadata and changelog edits belong in the reviewed PR so the exact candidate is inspectable. Do not create a version tag for an unverified, unmerged, or explicitly unreleased candidate.

After the accepted change is merged:

1. Fetch the target branch and verify the exact merged commit and its required checks.
2. Confirm the component's version source and changelog match that commit and the approved bump.
3. Check that the intended tag name does not already exist. Never move or overwrite a tag.
4. Create an annotated tag pointing at the exact verified merged commit, for example `git tag -a web/v1.2.3 <commit> -m "web v1.2.3"`.
5. Verify `git rev-parse <tag>^{}` equals the exact target commit, verify `git cat-file -t <tag>` returns `tag` (an annotated tag object), and verify the tag's component namespace. Record tag, target commit, and verification in the existing issue.

Tag creation and pushing require the applicable repository authorization. GitHub Releases, package publication, deployment, and automated release workflows are optional and are not implied by creating a Git tag.

Rollback tags are separate recovery references with their own naming and migration rules. Never use a rollback tag as a version tag or move either kind of tag.
