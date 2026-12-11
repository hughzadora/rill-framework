export type OperatingSystem = "macos" | "linux" | "windows";
export type PlatformKey = "claude-code" | "omp" | "codex-catalog";

export type Badge = {
  kind: "version" | "license" | "workflow" | "release" | "platform" | "os";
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

export type ReadmeSections = {
  features: string;
  "getting-started": string;
  usage: string;
  development: string;
  "project-structure": string;
  contributing: string;
  license: { spdx: string; path: string };
};

type OutputTarget = { path: "README.md"; template: "readme" };

export type References = {
  "repo-metadata": string;
  "package-manifest": string;
  "version-source"?: string;
  outputs: [OutputTarget];
};

export type ProjectInput = {
  schema_version: 2;
  identity: Identity;
  commands: CommandGroup;
  sections: ReadmeSections;
  references: References;
};

export type Diagnostic = {
  code: string;
  severity: "error" | "warning";
  path?: string;
  message: string;
};

export type OutputFile = OutputTarget & { content: string };
