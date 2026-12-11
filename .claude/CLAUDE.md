# Rill Framework

The repository ships an agent engineering workflow, a host-native skill bundle, and `rill-compiler`. It is not an execution runtime or a documentation platform. The README is the shared entry point for Agents and Humans: a discovery entry, not a specification or a source-of-truth map. Decisions and evidence live in the GitHub issue.

- Run `bun install --frozen-lockfile`, `bun run check`, `bun test`, and `claude plugin validate . --strict` from the root.
- Edit the relevant `rill-compiler.json` and regenerate with `bun run readme:build` or `bun run readme:build:package`; the drift check rejects a hand-edited README.
- `plugin.json` owns the shared plugin/compiler version. `bun run release:plan` is read-only and `bun run release:verify` verifies a consumer install from a tarball. Releases are immutable GitHub assets, not npm publications.
- `skills/rill-heritage/references/register.json` records upstream attribution and licenses. Update it in the same change when the adopted source, license, or integration changes.
- `evals/README.md` documents isolation, baseline evidence, and the behavioral runner. Model-backed runs need the stated filesystem boundary, credentials, and budget; they are not part of `bun run check`.
