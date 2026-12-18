export type PublisherType = "microsoft" | "fcc" | "partner";

export interface Skill {
  folder: string;
  name: string;
  description: string;
  /** Public folder on Microsoft's skill CDN where the publisher's files for this skill live. */
  sourceUrl?: string;
  /** Files published in that folder, as paths relative to it (for example files/SKILL.md). */
  files?: { path: string; size: number }[];
}

export interface Connector {
  id: string;
  displayName: string;
  description: string;
  mcpServerUrl: string | null;
  authType: string | null;
}

export interface Plugin {
  id: string;
  name: string;
  publisher: string;
  publisherType: PublisherType;
  shortDescription: string;
  description: string;
  tags: string[];
  iconUrl?: string;
  privacyUrl?: string;
  termsUrl?: string;
  version?: string;
  updated?: string;
  connectors: Connector[];
  skills: Skill[];
  source: "sample" | "graph";
}

export interface Catalog {
  generatedAt: string;
  plugins: Plugin[];
}

export const PUBLISHER_LABELS: Record<PublisherType, string> = {
  microsoft: "Published by Microsoft",
  fcc: "Admin-published connector",
  partner: "Partner",
};
