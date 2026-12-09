/**
 * Render verified README badges from validated declarations and canonical facts.
 *
 * This module never fetches status. It only constructs deterministic Shields
 * and GitHub URLs, so a build stays offline and a badge image remains a link
 * a visitor can verify at view time.
 */
import type { Badge, Diagnostic, Facts, OperatingSystem, PlatformKey, ProjectInput } from "./types";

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

const PLATFORM_LABELS: Record<PlatformKey, string> = {
  "claude-code": "Claude Code",
  omp: "OMP",
  "codex-catalog": "Codex catalog",
};

const OS_LABELS: Record<OperatingSystem, string> = {
  macos: "macOS",
  linux: "Linux",
  windows: "Windows",
};

function altFor(badge: Badge, input: ProjectInput, facts: Facts): string {
  if (badge.alt) return badge.alt;
  if (badge.kind === "version") return `Version ${facts.version} from the declared version source`;
  if (badge.kind === "license") return `License ${input.sections.license.spdx}`;
  if (badge.kind === "release") {
    // The image is the dynamic `github/v/release` endpoint, which renders the
    // repository's latest release, not the declared version; the link names the
    // declared tag. The alt says which is which instead of asserting they match.
    return `GitHub Release for declared version ${facts.version}; the image shows the latest release; not an npm publication claim`;
  }
  if (badge.kind === "platform") {
    // "Declared", not "supported": an allowlisted entry can be a catalog whose
    // host CLI flow nobody has exercised, and the wording must not overstate it.
    const names = (badge.platforms ?? []).map((key) => PLATFORM_LABELS[key]).join(", ");
    return `Declared platforms: ${names}`;
  }
  if (badge.kind === "os") {
    const names = (badge.os ?? []).map((key) => OS_LABELS[key]).join(", ");
    return `Operating systems: ${names}`;
  }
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
    if (badge.kind === "platform") {
      const platforms = badge.platforms ?? [];
      if (platforms.length === 0) {
        diagnostics.push({
          code: "badge-platform-missing",
          severity: "error",
          path: "identity.badges",
          message: "a platform badge needs at least one supported platform",
        });
        return [];
      }
      const value = platforms.map((key) => PLATFORM_LABELS[key]).join(" | ");
      return [{
        src: badgeUrl(badge.label ?? "platform", value),
        // `sections["getting-started"]` is a required input field, so this
        // anchor always resolves in a generated README; a hardcoded external
        // host URL would be an unverifiable claim.
        href: "#getting-started",
        alt: altFor(badge, input, facts),
      }];
    }
    if (badge.kind === "os") {
      const oses = badge.os ?? [];
      if (oses.length === 0) {
        diagnostics.push({
          code: "badge-os-missing",
          severity: "error",
          path: "identity.badges",
          message: "an operating-system badge needs at least one supported operating system",
        });
        return [];
      }
      const value = oses.map((key) => OS_LABELS[key]).join(" | ");
      return [{
        src: badgeUrl(badge.label ?? "OS", value),
        // Same target as the platform badge: the getting-started section is
        // where a consumer states prerequisites, and it always exists.
        href: "#getting-started",
        alt: altFor(badge, input, facts),
      }];
    }
    if (badge.kind === "release") {
      const image = new URL(`https://img.shields.io/github/v/release/${repo}`);
      image.searchParams.set("label", badge.label ?? "GitHub release");
      return [{
        src: image.toString(),
        href: `https://github.com/${repo}/releases/tag/v${facts.version}`,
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
