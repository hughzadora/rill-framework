# Rill Framework

Use `rill` to route work through Poteto Mode. For substantial changes, work from the existing GitHub issue and verify the candidate against its acceptance criteria.

Run `bun run check` and `bun test` from the repository root using the CI toolchain. Edit the relevant `rill-compiler.json` and run `bun run readme:build` or `bun run readme:build:package` to regenerate a README. Validate the bundle with `claude plugin validate . --strict`.

Record changed upstream dependencies and adapted material in `skills/rill-heritage/references/register.json`. Use `bun run release:plan` to inspect version allocation and `bun run release:verify` to test the tarball in a clean consumer. A merge to `main` can trigger release automation.

Behavioral evals run agent sessions and consume model usage. Before executing `bun evals/runner/run.ts`, verify the sandbox, credential boundary, and budget. A run that violates its study arms or isolation is invalid.
