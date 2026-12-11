import type { Badge, Diagnostic, OperatingSystem, PlatformKey, ProjectInput } from "./types";
import type { Facts } from "./facts";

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

function altFor(badge: Badge, input: ProjectInput, facts: Facts, diagnostics: Diagnostic[]): string {
  if (badge.kind === "workflow" && badge.alt && /^Release workflow \(manual dispatch available\) status(?: for [A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)?$/.test(badge.alt)) {
    diagnostics.push({
      code: "badge-workflow-alt-outdated",
      severity: "warning",
      path: "identity.badges",
      message: "manual dispatch support is not established by the workflow badge; rendered derived accessible text instead",
    });
    return `Release workflow status for ${input.identity.repository}`;
  }
  if (badge.alt) return badge.alt;
  if (badge.kind === "version") return `Version ${facts.version} from the declared version source`;
  if (badge.kind === "license") return `License ${input.sections.license.spdx}`;
  if (badge.kind === "release") {
    return `GitHub Release for declared version ${facts.version}; the image shows the latest release; not an npm publication claim`;
  }
  if (badge.kind === "platform") {
    const names = (badge.platforms ?? []).map((key) => PLATFORM_LABELS[key]).join(", ");
    return `Declared platforms: ${names}`;
  }
  if (badge.kind === "os") {
    const names = (badge.os ?? []).map((key) => OS_LABELS[key]).join(", ");
    return `Operating systems: ${names}`;
  }
  return `Release workflow status for ${input.identity.repository}`;
}

const BADGE_ORDER: Record<Badge["kind"], number> = { version: 0, license: 1, workflow: 2, release: 3, platform: 4, os: 5 };

export function renderBadges(
  input: ProjectInput,
  facts: Facts,
  diagnostics: Diagnostic[] = [],
): RenderedBadge[] {
  const badges = [...(input.identity.badges ?? [])].sort((a, b) => BADGE_ORDER[a.kind] - BADGE_ORDER[b.kind]);
  const repo = input.identity.repository;

  return badges.flatMap((badge) => {
    if (badge.kind === "version") {
      const label = badge.label ?? "version";
      return [{
        src: badgeUrl(label, facts.version),
        href: `https://github.com/${repo}/releases`,
        alt: altFor(badge, input, facts, diagnostics),
      }];
    }
    if (badge.kind === "license") {
      const label = badge.label ?? "license";
      return [{
        src: badgeUrl(label, input.sections.license.spdx),
        href: input.sections.license.path,
        alt: altFor(badge, input, facts, diagnostics),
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
        href: "#getting-started",
        alt: altFor(badge, input, facts, diagnostics),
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
        href: "#getting-started",
        alt: altFor(badge, input, facts, diagnostics),
      }];
    }
    if (badge.kind === "release") {
      const image = new URL(`https://img.shields.io/github/v/release/${repo}`);
      image.searchParams.set("label", badge.label ?? "GitHub release");
      return [{
        src: image.toString(),
        href: `https://github.com/${repo}/releases/tag/v${facts.version}`,
        alt: altFor(badge, input, facts, diagnostics),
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
      alt: altFor(badge, input, facts, diagnostics),
    }];
  }).map((badge) => ({
    src: escapeAttribute(badge.src),
    href: escapeAttribute(badge.href),
    alt: escapeAttribute(badge.alt),
  }));
}
