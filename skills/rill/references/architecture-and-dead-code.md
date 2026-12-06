# Architecture boundaries and dead code

Select checks for the languages and modules present. Preserve an existing project's native equivalents unless an approved change proves equivalent coverage. Qualify the relevant upstream release, license, runtime, supported config and commands before adopting or upgrading a tool.

| Codebase | Module boundaries and cycles | Unused code and dependencies |
| --- | --- | --- |
| TypeScript/JavaScript (Rill Starter baseline) | [rev-dep](https://github.com/jayu/rev-dep), with module boundary rules and circular import detection | [Knip](https://github.com/webpro-nl/knip), configured for actual workspace and runtime entry points |
| Python (when present) | [import-linter](https://github.com/import-linter/import-linter), with importable source roots and layer/cycle contracts | [Vulture](https://github.com/jendrikseipp/vulture) for source symbols; inspect the manifest and dependency tooling separately because Vulture does not validate unused dependency declarations |

## Run and verify the configured checks

- **rev-dep:** Use the project's checked-in config and native task (Starter uses `rev-dep config run`). Point it at the relevant TypeScript config and workspace graph; include path aliases and the actual module boundaries. Verify both a forbidden direction, such as shared code importing an application, and a real import cycle fail the check.
- **Knip:** Configure the real app, CLI, package, test and plugin entry points in the relevant workspace. Use the project's native Knip task, run at the configured scope. Verify it rejects a known unused dependency or code entry; do not exclude a whole workspace to hide findings.
- **Python:** Use the project's existing package runner for `lint-imports` and `vulture`, scoped to its Python roots. Validate layer and cycle contracts against both allowed and forbidden imports.

Use working fixtures or real code with both passing and deliberate violations to qualify coverage. Keep temporary fixtures isolated. Do not treat example configuration or a successful invocation on clean inputs as proof the gate rejects defects.

## Interpret the results

Record a migration baseline before moving boundaries; when changing imports, run the configured gate and resolve new violations. At final verification, compare results against the baseline and record accepted exceptions and pre-existing failures.

A static finding is a review candidate, not a delete instruction. Inspect callers, public exports, framework-discovered routes, scripts, dynamic imports, reflection, dependency injection, and generated source before removing code. Keep exclusions narrow, justified and reviewed. Rerun observable behavior tests for removals. Do not drop existing checks unless verified equivalents preserve their protection.
