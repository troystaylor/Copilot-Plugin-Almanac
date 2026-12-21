export type PublisherType = "microsoft" | "fcc" | "partner";

export interface Skill {
  folder: string;
  name: string;
  description: string;
  /** Public folder on Microsoft's skill CDN where the publisher's files for this skill live. */
  sourceUrl?: string;
  /** Files published in that folder, as paths relative to it (for example files/SKILL.md). */
  files?: { path: string; size: number }[];
  /** Set when the instructions were written by a community author, not by the plugin's publisher. */
  author?: { name: string; url: string };
}

export interface Connector {
  id: string;
  displayName: string;
  description: string;
  mcpServerUrl: string | null;
  /** Endpoint format for connectors whose URL is specific to each customer, such as a ServiceNow instance. */
  mcpUrlPattern?: string;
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
  /** URL slug, set by the build (scripts/prerender.mjs). The plugin's page is /plugins/<slug>/. */
  slug?: string;
  /** Set for a plugin that has left the catalog. Its page is kept as a record. */
  removed?: { on: string; lastSeen: string };
  privacyUrl?: string;
  termsUrl?: string;
  version?: string;
  updated?: string;
  /** Earlier versions, newest first. Present only when the plugin has more than one recorded version. */
  versionHistory?: { version: string; date: string }[];
  /** The publisher's setup documentation on Microsoft Learn, for admin-published connectors. */
  docsUrl?: string;
  connectors: Connector[];
  skills: Skill[];
  /** "learn" entries are summarized from Microsoft Learn, not read from the Graph catalog. */
  source: "sample" | "graph" | "learn";
}

export interface Catalog {
  generatedAt: string;
  plugins: Plugin[];
  /** Plugins that have left the catalog, kept as history. */
  removed?: Plugin[];
}

export const PUBLISHER_LABELS: Record<PublisherType, string> = {
  microsoft: "Published by Microsoft",
  fcc: "Admin-published connector",
  partner: "Partner",
};

/** The most viewed plugins of the past week, written nightly to /archive/trending.json. */
export interface Trending {
  generatedAt: string;
  top: { slug: string }[];
}
