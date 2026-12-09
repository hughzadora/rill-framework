/**
 * Render verified README badges from validated declarations and canonical facts.
 *
 * This module never fetches status. It only constructs deterministic Shields
 * and GitHub URLs, so a build stays offline and a badge image remains a link
 * a visitor can verify at view time.
 */
import type { Badge, Diagnostic, Facts, ProjectInput } from "./types";

export type RenderedBadge = {
  src: string;
  href: string;
  alt: string;
};

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function encodeShield(value: string): string {
  return encodeURIComponent(
    value.trim().replace(/_/g, "__").replace(/ /g, "_").replace(/-/g, "--"),
  );
}

function badgeUrl(label: string, value: string): string {
  return `https://img.shields.io/badge/${encodeShield(label)}-${encodeShield(value)}-blue`;
}

function isSafeRelativePath(value: string): boolean {
  return (
    value.length > 0 &&
    !value.startsWith("/") &&
    !value.startsWith("\\") &&
    !/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value) &&
    !/[\u0000-\u001f]/.test(value)
  );
}

function altFor(badge: Badge, input: ProjectInput, facts: Facts): string {
  if (badge.alt) return badge.alt;
  if (badge.kind === "version") return `Version ${facts.version} from the declared version source`;
  if (badge.kind === "license") return `License ${input.sections.license.spdx}`;
  return `Release workflow (manual dispatch available) status for ${input.identity.repository}`;
}

export function renderBadges(
  input: ProjectInput,
  facts: Facts,
  diagnostics: Diagnostic[] = [],
): RenderedBadge[] {
  const badges = input.identity.badges;
  if (!badges?.length) return [];
  const repo = input.identity.repository;

  return badges.flatMap((badge) => {
    if (badge.kind === "version") {
      const label = badge.label ?? "version";
      return [{
        src: badgeUrl(label, facts.version),
        href: `https://github.com/${repo}/releases`,
        alt: altFor(badge, input, facts),
      }];
    }
    if (badge.kind === "license") {
      const label = badge.label ?? "license";
      if (!isSafeRelativePath(input.sections.license.path)) {
        diagnostics.push({
          code: "badge-license-target-unsafe",
          severity: "error",
          path: "sections.license.path",
          message: "a license badge target must be a repository-relative path, not an absolute path or URL",
        });
        return [];
      }
      return [{
        src: badgeUrl(label, input.sections.license.spdx),
        href: input.sections.license.path,
        alt: altFor(badge, input, facts),
      }];
    }
    if (!badge.workflow) {
      diagnostics.push({
        code: "badge-workflow-missing",
        severity: "error",
        path: "identity.badges",
        message: "a workflow badge needs a workflow file name",
      });
      return [];
    }
    const file = badge.workflow;
    const image = new URL(`https://img.shields.io/github/actions/workflow/status/${repo}/${file}`);
    image.searchParams.set("label", badge.label ?? "release workflow");
    return [{
      src: image.toString(),
      href: `https://github.com/${repo}/actions/workflows/${file}`,
      alt: altFor(badge, input, facts),
    }];
  }).map((badge) => ({
    src: escapeAttribute(badge.src),
    href: escapeAttribute(badge.href),
    alt: escapeAttribute(badge.alt),
  }));
}
