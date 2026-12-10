# Architecture boundaries and dead code

Use the project's supported native checks. In TypeScript/JavaScript, Rill Starter uses rev-dep for forbidden dependencies and cycles, and Knip for unused files, exports, and dependencies. In Python, import-linter can guard layers and cycles, and Vulture can flag unused symbols; validate unused dependencies separately.

Use actual project boundaries, aliases, workspace and framework entry points, and generated or dynamic code. Qualify coverage with an allowed graph, a forbidden edge, a cycle, and known unused entries. Record a baseline before changing architecture and verify the affected graph afterwards. A warning is a review candidate, not proof of dead code.

Before removal, inspect public exports, scripts, routes and plugin discovery, reflection, dynamic imports, and generated callers. Keep exclusions narrow and justified, and re-run behavior tests. Preserve existing coverage when changing tools. Do not exclude whole workspaces or delete a check to hide findings.
