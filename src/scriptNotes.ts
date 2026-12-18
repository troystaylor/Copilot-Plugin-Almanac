import type { Plugin, Skill } from "./types";

const SCRIPT_EXTENSIONS = new Set([".py", ".js", ".mjs", ".cjs", ".ts", ".mts", ".sh", ".bash", ".ps1", ".bat", ".cmd"]);

/** True for executable script files. TypeScript declaration files (.d.ts) are documentation, not scripts. */
export function isScript(path: string): boolean {
  const name = (path.split("/").pop() ?? "").toLowerCase();
  if (name.endsWith(".d.ts")) return false;
  const dot = name.lastIndexOf(".");
  return dot >= 0 && SCRIPT_EXTENSIONS.has(name.slice(dot));
}

export const SANDBOX_DOC_URL = "https://learn.microsoft.com/plugins/declarative-agent-skills#script-execution-sandbox";

/** Limits from Microsoft's documentation of the skill script sandbox. */
export const SANDBOX_POINTS = [
  "Scripts run in a sandbox with no network access at runtime, except during browser use.",
  "They can't install packages or make authenticated calls, and can only use the packages and tools already in the sandbox.",
  "They can't call connectors, API plugins or MCP servers. The agent calls those instead.",
  "Which script types run depends on the product. Copilot Studio documents Python; Copilot Chat and declarative agents list .py, .js, .mjs, .cjs, .ts, .mts, .sh and .bash.",
];

export const SCRIPT_REVIEW_NOTE = "The Almanac hasn't run or reviewed these scripts. Read them before you use them.";

export interface SkillScripts {
  skill: Skill;
  /** Script paths relative to the skill folder. */
  paths: string[];
}

/** The scripts published with a plugin's skills, from the catalog's file lists. */
export function scriptsInPlugin(plugin: Plugin): SkillScripts[] {
  return plugin.skills
    .map((skill) => ({
      skill,
      paths: (skill.files ?? []).map((f) => f.path.replace(/^files\//, "")).filter(isScript),
    }))
    .filter((s) => s.paths.length > 0);
}

/** Markdown for the generated project's README and NOTICE: the script list and the sandbox limits. */
export function scriptsMarkdown(entries: { skill: string; paths: string[] }[]): string {
  const total = entries.reduce((n, e) => n + e.paths.length, 0);
  const rows = entries.map((e) => `| \`${e.skill}\` | ${e.paths.map((p) => `\`${p}\``).join(", ")} |`).join("\n");
  return `## Scripts

${total} script${total === 1 ? "" : "s"} in ${entries.length} skill${entries.length === 1 ? "" : "s"} came with this plugin:

| Skill | Scripts |
| --- | --- |
${rows}

**Sandbox limits.** According to [Microsoft's documentation](${SANDBOX_DOC_URL}):

${SANDBOX_POINTS.map((p) => `- ${p}`).join("\n")}

${SCRIPT_REVIEW_NOTE}
`;
}
