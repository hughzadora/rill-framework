/**
 * Typed shapes for the validated project input document.
 *
 * The JSON Schema (`src/schema/input.schema.json`) is the authority; these
 * types describe the same document for TypeScript callers. The schema
 * validates before anything is trusted, so these types never observe invalid
 * input.
 */

export type ProjectKind = "web" | "non-web" | "library";

export type Identity = {
  name: string;
  tagline: string;
  description: string;
  /** owner/repo; must match the checkout's origin for remote-facing operations. */
  repository: string;
  homepage?: string;
};

export type CommandGroup = {
  install: string[];
  check?: string[];
  test?: string[];
  run?: string[];
  build?: string[];
};

export type SectionBody = { enabled: boolean; content: string };

export type SectionGettingStarted = { enabled: boolean; prerequisites?: string };

export type SectionChangelog = { enabled: boolean; path?: string };

export type SectionLicense = { enabled: boolean; spdx: string; path: string };

export type TemplateName = "readme" | "docs-index";

export type OutputTarget = {
  /** Relative path inside the consumer repository. No `..` segments. */
  path: string;
  template: TemplateName;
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
