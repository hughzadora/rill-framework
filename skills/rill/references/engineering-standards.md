# Engineering standards

## Shared TypeScript baseline

Rill Starter is the opinionated example of these choices. The baseline is common to CLI, API, Web, and other TypeScript delivery. Existing projects keep their working conventions unless a migration is approved.

| Area | Preferred tools and conventions |
| --- | --- |
| Language, runtime and tooling | Strict TypeScript, Bun workspaces and one frozen lockfile, mise for pinned toolchain versions |
| Executable contracts | Zod for TypeScript runtime validation; derive TypeScript types from the authoritative schema where appropriate |
| Type gate | `tsrs` once qualified; use the project's supported TypeScript checker until strictness, project references, framework-generated types, and type-error regression tests prove equivalent coverage |
| Formatting and lint | Oxfmt and Oxlint with one canonical configuration each; EditorConfig for editor-neutral whitespace; typos for spelling |
| Dependency and architecture checks | [rev-dep and Knip](architecture-and-dead-code.md) for module contracts, cycles, and unused code/dependencies |
| Tasks and verification | Turborepo for workspace task orchestration; project-native behavior tests (Vitest in Starter) |
| Git and releases | [Lefthook and Commitlint](verification-tiers.md#git-hooks) for staged checks and message checks; [SemVer](../../rill-deliver/references/versioning.md) for artifact versions |

Keep one owner for each version and command. Pin compatible versions in the toolchain, manifests, and lockfile rather than independently pinning competing copies of a tool. Verify the actual commands and negative cases before claiming gates work. Do not keep two required type gates or weaken the existing one when qualifying `tsrs`. Python or shell can supplement the baseline when TypeScript is unsuitable or disproportionately costly; use the existing native tooling for that work rather than making extra language stacks mandatory.

Use the official upstream scaffolds only where they fit. Keep deployable apps in `apps/` and genuinely shared code in `packages/`; create packages only for real consumers. Keep Turbo task inputs, outputs, and dependencies explicit. Never cache deployments or other external writes as deterministic tasks or require paid remote caching. A consumer should install and run the supported checks and a real usable slice without the template checkout, private services, credentials, or a specific AI host. Keep generated and third-party notices accurate.

## Optional Web and UI

Web runtime, UI, and browser tooling belong only to projects that use them. Use React and Vite with the supported TanStack Start/Router ecosystem where appropriate, shadcn/ui with Base UI, and Tailwind CSS. Add TanStack Query or Motion only when they serve the experience. Qualify the actual versions together on the runnable app. Bun is not a reason to override the framework's supported production runtime. For separate HTTP APIs, Hono is an option; do not duplicate TanStack routes or domain behavior to add a second router. Add persistence (e.g. Drizzle) or authentication (e.g. Better Auth) only when justified. Evaluate optional component tooling for a concrete unmet need; do not add UI SDK or replace Base UI by default.

Use semantic tokens and accessible primitives; let the product retain its own visual identity. Aim for WCAG 2.2 AA where applicable. Design around real tasks, representative screen sizes, keyboard and focus behavior, contrast, touch targets, zoom, and reduced motion. Provide genuine loading, empty, validation, error, success, and recovery states. Use Motion to communicate a useful transition, not for decoration. Use the [verification tiers](verification-tiers.md#browser-verification) for browser requirements.

- **Product and marketing:** Stripe and Apple are references for typography and whitespace, clear hierarchy, purposeful imagery and motion, and restrained decoration.
- **Console and dashboard:** shadcn/ui is a reference for readable density, consistent controls, semantic state colors, and keyboard-first interactions.

## Optional Cloudflare deployment

When suitable, use the native Cloudflare stack: Workers with static assets and maintained Vite integration where supported, D1 with Drizzle for relational data, KV only for suitable non-authoritative data, R2 for objects, Queues for background jobs, and Cloudflare Email Service for justified email needs. Use documented binding types and safe fixtures, explicit failure handling and migrations; keep domain logic independent of I/O. Verify quotas, limits, compatibility, security and pricing before adoption. No paid resources, real email, DNS change, or deployment without authorization.

## Local execution and exploration

Run repository-native checks locally. Use CI for hosted-only environment, OS matrices, unavailable local requirements, and authoritative remote status; see [verification tiers](verification-tiers.md) for scope. Evaluate dependencies, licensing, external inputs, authorization, secrets, migrations, and recovery according to the actual risk.

Use `fd` or native listing for paths and `rg` for text. When installed, use `ast-grep outline` (or the host's available outline integration) for structure, and `ast-grep run/scan` for syntax. Use a compiler, LSP, or targeted reads for types and cross-file semantics. Preview bulk rewrites before applying. If a useful tool is absent, report that and fall back to the existing tools without installing it solely for reconnaissance.
