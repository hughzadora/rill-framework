/**
 * Typed shapes for the validated project input document.
 *
 * The JSON Schema (`src/schema/input.schema.json`) is the authority; these
 * types describe the same document for TypeScript callers. The schema
 * validates before anything is trusted, so these types never observe invalid
 * input.
 */

export type ProjectKind = "web" | "non-web" | "library";

export type BadgeKind = "version" | "license" | "workflow" | "release" | "platform" | "os";

export type OperatingSystem = "macos" | "linux" | "windows";

export type PlatformKey = "claude-code" | "omp" | "codex-catalog";

export type Badge = {
  kind: BadgeKind;
  label?: string;
  alt?: string;
  workflow?: string;
  platforms?: PlatformKey[];
  os?: OperatingSystem[];
};

export type Identity = {
  name: string;
  tagline: string;
  description: string;
  /** owner/repo; must match the checkout's origin for remote-facing operations. */
  repository: string;
  homepage?: string;
  badges?: Badge[];
};

export type CommandGroup = {
  install: string[];
  check?: string[];
  test?: string[];
  run?: string[];
  build?: string[];
};

/** A consumer-authored section beyond the built-in set. */
export type ExtraSection = {
  id: string;
  title: string;
  enabled: boolean;
  content: string;
  children?: string[];
};

export type SectionBody = { enabled: boolean; content: string };

export type SectionGettingStarted = { enabled: boolean; prerequisites?: string };

export type SectionChangelog = { enabled: boolean; path?: string };

export type SectionLicense = { enabled: boolean; spdx: string; path: string };

export type TemplateName = "readme" | "docs-index";

export type DocsEntry = { title: string; path: string; purpose: string };

export type OutputTarget = {
  /** Relative path inside the consumer repository. No `..` segments. */
  path: string;
  template: TemplateName;
  /** Required when template is `docs-index`. */
  header?: string;
  documents?: DocsEntry[];
};

export type References = {
  "repo-metadata": string;
  "package-manifest": string;
  "version-source"?: string;
  heritage?: string;
  outputs: OutputTarget[];
};

export type ProjectInput = {
  schema_version: 1;
  identity: Identity;
  kind: ProjectKind;
  commands: CommandGroup;
  sections: {
    /** Optional explicit sequence; without it the built-in order applies. */
    order?: string[];
    /** Consumer-authored sections beyond the built-in set. */
    extra?: ExtraSection[];
    about: SectionBody;
    "getting-started": SectionGettingStarted;
    usage: SectionBody;
    configuration?: SectionBody;
    architecture?: SectionBody;
    roadmap?: SectionBody;
    contributing?: SectionBody;
    support?: SectionBody;
    changelog?: SectionChangelog;
    acknowledgments?: SectionBody;
    license: SectionLicense;
  };
  references: References;
};

export type Diagnostic = {
  code: string;
  severity: "error" | "warning";
  path?: string;
  message: string;
};

export type OutputFile = {
  path: string;
  content: string;
  template: TemplateName;
};
