# Rill Framework

The repository ships a host-native skill bundle and `rill-compiler`, not an execution runtime. `hooks/hooks.json` is the Claude Code lifecycle entry. Keep activation out of shared instructions and consume pstack from its independent installation. Use the existing GitHub issue for decisions and evidence.

- Run `bun install --frozen-lockfile`, `bun run check`, `bun test`, and `claude plugin validate . --strict` from the root. CI pins Bun and reads the Semgrep pin from `packages/rill-compiler/src/quality/rules.ts`. Missing tools and wrong versions fail closed.
- Edit the relevant `rill-compiler.json` and regenerate with `bun run readme:build` or `bun run readme:build:package`; do not edit generated READMEs. Their [source map](../README.md#canonical-sources) identifies the authorities and checks.
- `plugin.json` owns the shared plugin/compiler version. Release planning is read-only; `bun run release:verify` verifies a consumer install from a tarball. Releases are immutable GitHub assets, not npm publications.
- `skills/rill-heritage/references/register.json` records dependencies, tools, and adapted ideas. Update it with the actual license and revision in the same change.
- `evals/README.md` documents isolation, baseline evidence, and the behavioral runner. Model-backed runs require the established filesystem boundary, credentials, and budget; they are not part of `bun run check`.
