# GitHub project portal

The repository page helps visitors evaluate the project and get started. Link to the canonical product and architecture documents for technical details.

## Two modes

- **Audit:** report concrete defects such as stale screenshots, unverifiable badges, broken links or commands, inflated claims, missing license or security reporting, and README content that duplicates or contradicts the project's actual documentation. Leave repository files and settings unchanged.
- **Create:** build or rebuild the portal from verified evidence. Trace every claim to the repository, its published artifacts, or a recorded release.

Omit unverified metrics, release claims, and features. Exclude decorative badge walls, mockups of unimplemented screens, placeholder homepage URLs, and keyword-stuffed topics. Keep security reporting private and direct disclosures to the verified reporting channel. Record missing evidence as a gap.

## Portal surfaces

Check each surface and record gaps for anything the project needs but cannot verify.

| Surface | What belongs there |
| --- | --- |
| Repository description | One sentence stating what the project is and who it serves. |
| Homepage | The real product or documentation URL, or empty if none exists. |
| Topics | A small set of accurate discovery terms. |
| README | Value proposition, working first-use path, a short architecture overview, and links to real documentation when it exists. |
| Badges | Verified, meaningful CI status, supported versions, or license. |
| Screenshots or demo | Current captures of the actual product or a working demo link. |
| Quick start | Commands verified from a clean checkout of the current published version. For projects without a release, verify a default-branch commit and record its SHA. |
| Documentation entry point | A link to whatever documentation the project actually keeps. Record a gap only when the project has docs that visitors cannot find. |
| Contribution guidance | How to propose work, the local check command, and the commit and PR conventions. |
| Security reporting | A verified private reporting channel. |
| License | The license file and its name. |

## Visual and editorial direction

Choose the direction that matches the product and use its own identity.

**Product and marketing projects** can draw on Stripe and Apple for presentation:

- Place a concise value proposition near the top.
- Use restrained typography, generous spacing, and descriptive headings.
- Show real product imagery that explains the experience.
- Put the verified quick start near the top.

**Console and dashboard projects** can draw on shadcn/ui for presentation:

- Explain what the tool does, who it serves, and exactly how to start.
- Provide scannable navigation and a short architecture or feature map.
- Use current screenshots of the actual interface with readable data.
- State version, maturity, and supported platforms plainly.

Use short paragraphs and meaningful badges. Omit fabricated stars, downloads, contributor counts, and activity indicators. Use the project's own branding. Avoid copying another project's branding or implying an affiliation. Reserve production-ready claims for projects with supporting evidence.

## Maturity

State the project's maturity in the README and repository description. Ground it in actual maintenance and release evidence:

- **Active.** Maintained, with recent work and documented support where applicable.
- **Experimental.** Usable with behavior or APIs that may change without notice.
- **Maintenance.** Receives critical fixes only.
- **Pre-release.** An alpha, beta, or release candidate is available. State its version and stability expectations.
- **Archived.** Maintenance has ended. Link to the successor if one exists.

## Social Preview

Inspect the repository for its existing logo, screenshots, and product imagery. Produce artwork only when the real product identity and available assets support it. Leave the Social Preview empty and record a gap when evidence is missing.

GitHub accepts PNG, JPG, or GIF files under 1 MB. GitHub recommends at least 640×320 pixels and 1280×640 for best display. Transparent PNG is supported. A solid background is a practical default when contrast on different backgrounds is uncertain. Use the project's verified name and identity.

A repository maintainer uploads the image in GitHub **Settings → Social preview → Edit**. GitHub supports uploads to public repositories and to private repositories that previously hosted an uploaded preview. GitHub has no documented CLI or public API upload method. Deliver the artwork and upload instructions when manual upload is pending. Verify the rendered result after upload.

## Quality checklist

- [ ] Description, homepage, and topics are accurate and current.
- [ ] The value proposition is concise and specific to the project.
- [ ] Quick-start commands pass from a clean checkout of the published version or documented default-branch commit.
- [ ] Badges and screenshots reflect the current project.
- [ ] Published docs, demo, license, and security reporting links resolve.
- [ ] Maturity and status match actual maintenance and release history.
- [ ] Headings, spacing, and hierarchy render correctly on desktop and mobile widths.
- [ ] Images have meaningful alt text.
- [ ] The README links to the project's real documentation when it has any.
- [ ] Branding, affiliations, and metrics are backed by evidence.
- [ ] Social Preview is verified after upload, pending manual upload, or omitted with the reason recorded.

## README boundaries

Keep the value proposition, first-use path, and a short architecture overview in the public README. Link to the canonical product and architecture documents for detail. When a product claim changes, update the canonical document first, then its README summary.

## Generate the portal from the compiler

When the repository has `rill-compiler` available, derive the README from it instead of hand-editing it. The compiler reads one validated input document plus the consumer's own canonical manifests; templates never invent facts.

- Author genuine product intent once in the input document (identity, sections, verified commands). Do not edit generated files by hand; the drift check will reject them.
- Read the diagnostics and fix the named input, schema, or manifest. A `wrong-repository` or `origin-unreadable` code (raised only when the run passes `--verify-remote`) means remote-facing work must stop here, not that the write should be forced.
- Audit mode stays read-only: run `rill-compiler check` and report `output-stale` or `output-missing` findings without rebuilding. Only the Create mode writes.
- Retain the editorial, visual, maturity, and Social Preview criteria above: the compiler renders structure, and it cannot verify a claim, a badge, an image, or a command for you. Verify quick-start commands from the documented checkout and record any gap it does not cover.
- `identity.badges` renders a concise linked header row from declared `version`, `license`, `workflow`, `release`, `platform`, and `os` badges. Static version and license values come from the declared version source and license section; the workflow badge links to the named Actions workflow and displays its status when a visitor views GitHub; the release badge links to the GitHub Release for the declared version without implying npm publication — its image is the dynamic GitHub endpoint and renders the repository's latest release while the link names the declared version's tag, and it accepts no authored alt text because that wording is derived from canonical facts; the platform badge lists only allowlisted host platforms and describes catalog-only host flows separately; the operating-system badge lists only allowlisted operating systems the consumer declares as supported. The compiler never fetches status, proves a GitHub Release exists, implies npm publication, verifies a host CLI flow, tests operating-system support, or treats a manual-dispatch-capable release workflow as mandatory CI. Platform and operating-system badges read `Declared platforms:` and `Operating systems:`, never "verified" or "supported" support. The compiler derives a workflow badge's accessible text from the repository and workflow name when the input declares none; when the input does declare one, the schema is the authority for which spellings are acceptable, and an accepted spelling is rendered as written. Verify each badge target separately; a generated URL is not proof of status, platform support, or operating-system support.
- When the compiler is not installed, do not write a substitute generator. Record the missing tool as a gap and deliver the portal by hand for this change, noting it in the issue.

## Delivery

Verify the rendered repository page. Record findings or delivery evidence in the existing GitHub issue when authorized, or in the PR or response. Include link, image, and layout checks, Social Preview status, and any remaining gaps.
