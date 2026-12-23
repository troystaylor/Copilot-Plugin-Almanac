import { strToU8, zipSync } from "fflate";
import { colorFor } from "./PluginIcon";
import type { Plugin, Skill } from "./types";
import { isScript, scriptsMarkdown } from "./scriptNotes";

export interface ScaffoldFile {
  path: string;
  text?: string;
  bytes?: Uint8Array;
  /** Set for images so the viewer can preview them. */
  mime?: string;
  /** Where the content was retrieved from, for files published by the plugin's publisher. */
  origin?: string;
}

export interface BuildProgress {
  done: number;
  total: number;
}

const VENDOR_HOST = "https://res.cdn.office.net/";
/** Instruction files the Almanac itself serves, for skills whose publisher distributes none. */
const CURATED_PATH = "/curated/skills/";
/** The plugin manifest accepts at most 20 entries in agentSkills. */
const MAX_MANIFEST_SKILLS = 20;
const IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

// Template placeholders like ${{TEAMS_APP_ID}} are written as §{{...}} so they survive template literals.
const fx = (s: string) => s.replaceAll("§{{", "$" + "{{");

export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "plugin";

const clip = (s: string, n: number) => {
  if (s.length <= n) return s;
  const cut = s.slice(0, n - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > n * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, "")}…`;
};

const title = (s: string) => s.split(/[-_\s]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

const json = (o: unknown) => JSON.stringify(o, null, 2) + "\n";

/**
 * The same provision and publish steps that `wiqd plugin create` writes. `shared` is true for m365agents.yml (provision
 * shares through AGENT_SCOPE and publish goes to the tenant catalog); the local file has the same steps.
 */
const PROVISION_STEPS = (name: string, projectId?: string) => fx(`# yaml-language-server: $schema=https://aka.ms/m365-agents-toolkits/v1.12/yaml.schema.json
version: v1.12

environmentFolderPath: ./env

provision:
  # Creates the app registration.
  - uses: teamsApp/create
    with:
      name: ${name}§{{APP_NAME_SUFFIX}}
    writeToEnvironmentFile:
      teamsAppId: TEAMS_APP_ID

  # Builds the app package with the latest environment values.
  - uses: teamsApp/zipAppPackage
    with:
      manifestPath: ./appPackage/manifest.json
      outputZipPath: ./appPackage/build/appPackage.§{{TEAMSFX_ENV}}.zip
      outputFolder: ./appPackage/build

  - uses: teamsApp/validateAppPackage
    with:
      appPackagePath: ./appPackage/build/appPackage.§{{TEAMSFX_ENV}}.zip

  - uses: teamsApp/update
    with:
      appPackagePath: ./appPackage/build/appPackage.§{{TEAMSFX_ENV}}.zip

  # Extends the app to Microsoft 365 Copilot.
  - uses: copilotAgent/publish
    with:
      appPackagePath: ./appPackage/build/appPackage.§{{TEAMSFX_ENV}}.zip
      scope: §{{AGENT_SCOPE}}
    writeToEnvironmentFile:
      titleId: M365_TITLE_ID
      appId: M365_APP_ID
      shareLink: SHARE_LINK

publish:
  - uses: teamsApp/zipAppPackage
    with:
      manifestPath: ./appPackage/manifest.json
      outputZipPath: ./appPackage/build/appPackage.§{{TEAMSFX_ENV}}.zip
      outputFolder: ./appPackage/build

  - uses: teamsApp/validateAppPackage
    with:
      appPackagePath: ./appPackage/build/appPackage.§{{TEAMSFX_ENV}}.zip

  - uses: teamsApp/update
    with:
      appPackagePath: ./appPackage/build/appPackage.§{{TEAMSFX_ENV}}.zip

  # Submits the app to the tenant catalog.
  - uses: copilotAgent/publish
    with:
      appPackagePath: ./appPackage/build/appPackage.§{{TEAMSFX_ENV}}.zip
      scope: tenant
    writeToEnvironmentFile:
      titleId: M365_PUBLISHED_TITLE_ID
      appId: M365_PUBLISHED_APP_ID
${projectId ? `projectId: ${projectId}\n` : ""}`);
async function drawIcon(size: number, kind: "color" | "outline", letter: string, color: string): Promise<Uint8Array> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (kind === "color") {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "#fff";
    ctx.font = `600 ${size * 0.55}px "Segoe UI", Arial, sans-serif`;
    ctx.fillText(letter, size / 2, size / 2 + size * 0.03);
  } else {
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, size / 2 - 2, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#fff";
    ctx.font = `600 ${size * 0.5}px "Segoe UI", Arial, sans-serif`;
    ctx.fillText(letter, size / 2, size / 2 + size * 0.03);
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not render icon");
  return new Uint8Array(await blob.arrayBuffer());
}

function skillStub(name: string, description: string): string {
  return `---
name: ${JSON.stringify(name)}
description: ${JSON.stringify(description)}
---

# ${title(name)}

<!-- TODO: Replace this placeholder with your own instructions for this skill. The description above
     tells Copilot when to use it; this body tells Copilot how. -->

## When to use this skill

- TODO: list the requests that should trigger this skill.

## How to do it

1. TODO: describe the steps Copilot should follow, and which connector tools to call.

## What to watch for

- TODO: note constraints, required confirmations, and anything the skill must not do.
`;
}

interface Community {
  count: number;
  author: { name: string; url: string };
}

function readme(
  plugin: Plugin,
  folder: string,
  envVars: string[],
  vendorSkills: number,
  scriptsMd: string,
  community: Community | null,
): string {
  const skillRows = plugin.skills.map((s) => `| \`${s.name}\` | ${s.description.replace(/\|/g, "\\|")} |`).join("\n");
  const connectorRows = plugin.connectors
    .map((c) => `| ${c.displayName} | ${c.mcpServerUrl ? `\`${c.mcpServerUrl}\`` : c.mcpUrlPattern ? `\`${c.mcpUrlPattern}\` (your own endpoint)` : "—"} | ${c.authType ?? "—"} |`)
    .join("\n");
  const skillRow = vendorSkills
    ? `One folder per skill. ${vendorSkills} of ${plugin.skills.length} contain ${community ? `instructions written by ${community.author.name}, not by the plugin's publisher` : "the instructions the publisher distributes with the plugin"}${vendorSkills < plugin.skills.length ? "; the rest hold a placeholder body" : ""}`
    : "One folder per skill, with the catalog name and description and a placeholder body";
  return `# ${plugin.name}

A WIQD plugin project for **${plugin.name}**${plugin.publisher && plugin.publisher !== plugin.name ? ` (${plugin.publisher})` : ""}, generated by the Copilot Plugin Almanac.

## What's inside

| Path | Purpose |
| --- | --- |
| \`appPackage/manifest.json\` | Plugin manifest: ${plugin.connectors.length ? "connector and " : ""}skill registrations |
| \`appPackage/skills/*/\` | ${skillRow} |
| \`m365agents.yml\`, \`m365agents.local.yml\` | Microsoft 365 Agents Toolkit provisioning |
| \`env/\` | Environment files |
${vendorSkills ? "| `NOTICE.md` | Where the skill content comes from, with links and terms |\n" : ""}
${plugin.connectors.length ? `## Connectors\n\n| Name | MCP server | Authorization |\n| --- | --- | --- |\n${connectorRows}\n${plugin.connectors.some((c) => !c.mcpServerUrl) ? "\nConnectors without an MCP server URL are listed for reference only. The manifest registers remote MCP servers, so they are not included in `agentConnectors`.\n" : ""}` : ""}
${plugin.skills.length ? `## Skills (${plugin.skills.length})\n\n${plugin.skills.length > MAX_MANIFEST_SKILLS ? `The manifest allows at most ${MAX_MANIFEST_SKILLS} skills, so \`appPackage/manifest.json\` registers the first ${MAX_MANIFEST_SKILLS}. The other skill folders are in \`appPackage/skills/\` but aren't registered. Edit \`agentSkills\` to choose which ${MAX_MANIFEST_SKILLS} to ship.\n\n` : ""}| Skill | Description |\n| --- | --- |\n${skillRows}\n` : ""}
${vendorSkills ? (community ? `## Skill content\n\nThe skill instructions in this project were written by ${community.author.name}, independently, from the skill names and descriptions that ${plugin.publisher || "the plugin's publisher"} documents publicly. They are not ${plugin.publisher || "the publisher"}'s own instructions and are not endorsed by them. They are published under the MIT license at ${community.author.url}. See [NOTICE.md](./NOTICE.md).\n` : `## Skill content\n\nThe skill instructions in this project were written by ${plugin.publisher || "the plugin's publisher"} and retrieved unchanged from Microsoft's public skill CDN, where the plugin distributes them. Copyright remains with the publisher. See [NOTICE.md](./NOTICE.md) for sources and terms before you reuse or change them.\n`) : ""}
${scriptsMd}
## Get started

1. In \`appPackage/manifest.json\`, replace the \`developer\` placeholders (name and URLs) with your own details.
2. ${vendorSkills ? "Review the skill instructions under `appPackage/skills/` and replace any `TODO` placeholders." : "Write the body of each `appPackage/skills/*/SKILL.md`. Replace the `TODO` lines."}
${envVars.length ? `3. Copy \`env/.env.dev.user.sample\` to \`env/.env.dev.user\` and fill in ${envVars.map((v) => `\`${v}\``).join(", ")}. Create the OAuth client registration in the Teams Developer Portal (**Tools > OAuth client registration**) first. Never commit the \`.user\` file.\n4.` : "3."} Install [Work IQ Dev Tools](https://microsoft.github.io/wiqd/getting-started/installation/) (\`wiqd\`) and check the project offline:

   \`\`\`
   wiqd plugin validate --mode source --env dev
   \`\`\`
${envVars.length ? "5." : "4."} Sign in, then provision the plugin to your tenant and share it with yourself or your team:

   \`\`\`
   wiqd auth login --interactive
   wiqd plugin provision --env dev
   wiqd plugin share --env dev --scope users --email you@yourcompany.com
   \`\`\`
${envVars.length ? "6." : "5."} To get a ZIP instead, run \`wiqd plugin package --env dev\`, then \`wiqd plugin validate --mode package --env dev --package-file "<zip>"\` (package validation uploads the ZIP, so sign in first).

You can also do all of this in conversation: install the WIQD plugin in GitHub Copilot CLI or Claude Code (\`copilot plugin install wiqd@awesome-copilot\`) and ask it to validate, provision and share this project.

Folder name suggestion: \`${folder}\`.
`;
}

function notice(plugin: Plugin, vendor: { skill: Skill; count: number }[], scriptsMd: string, community: Community | null): string {
  const who = plugin.publisher || "the plugin's publisher";
  if (community) {
    const rows = vendor
      .map(({ skill, count }) => `| \`${skill.name}\` | ${count} | ${new URL(`${skill.sourceUrl}/files/SKILL.md`, window.location.origin).href} |`)
      .join("\n");
    return `# Notice

The skill folders under \`appPackage/skills/\` that are not placeholders contain instructions written by ${community.author.name}. They were written independently from the skill names and descriptions that ${who} documents publicly. They are not ${who}'s own instructions, and ${who} has not endorsed them.

They are published under the MIT license in ${community.author.url}. Keep that license notice if you reuse them.

## Sources

| Skill | Files | Source |
| --- | --- | --- |
${rows}
${scriptsMd ? `\n${scriptsMd}` : ""}`;
  }
  const terms = [
    plugin.termsUrl ? `- Terms of use: ${plugin.termsUrl}` : "",
    plugin.privacyUrl ? `- Privacy policy: ${plugin.privacyUrl}` : "",
  ].filter(Boolean);
  const rows = vendor
    .map(({ skill, count }) => `| \`${skill.name}\` | ${count} | ${skill.sourceUrl}/files/SKILL.md |`)
    .join("\n");
  return `# Notice

The skill folders under \`appPackage/skills/\` that are not placeholders contain instructions written and published by ${who}. They were retrieved unchanged from Microsoft's public skill CDN, where the plugin distributes them, and are included by the Copilot Plugin Almanac so you can read them and use them as a starting point.

Copyright in this content remains with ${who}. The Almanac does not grant any license to it. Review the publisher's terms before you reuse, modify or republish it.

${terms.length ? `${terms.join("\n")}\n` : "No terms link was available. Contact the publisher for its terms.\n"}
## Sources

| Skill | Files | Source |
| --- | --- | --- |
${rows}
${scriptsMd ? `\n${scriptsMd}` : ""}`;
}

function extOf(path: string): string {
  const name = path.split("/").pop() ?? "";
  return name.includes(".") ? name.slice(name.lastIndexOf(".") + 1).toLowerCase() : "";
}

async function fetchVendorFile(url: string): Promise<Pick<ScaffoldFile, "text" | "bytes">> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(bytes) };
  } catch {
    return { bytes };
  }
}

/**
 * Fetches the files each skill's publisher distributes with the plugin. A skill is only included when its
 * SKILL.md could be retrieved; otherwise the caller falls back to a placeholder.
 */
async function fetchVendorSkills(plugin: Plugin, onProgress?: (p: BuildProgress) => void) {
  const jobs = plugin.skills.flatMap((skill) =>
    (skill.sourceUrl?.startsWith(VENDOR_HOST) || skill.sourceUrl?.startsWith(CURATED_PATH)) && skill.files
      ? skill.files
          .filter((f) => !f.path.split("/").includes(".."))
          .map((f) => ({ skill, file: f, url: `${skill.sourceUrl}/${f.path}` }))
      : [],
  );
  const bySkill = new Map<Skill, ScaffoldFile[]>();
  const failed = new Set<Skill>();
  let done = 0;
  let next = 0;

  await Promise.all(
    Array.from({ length: Math.min(6, jobs.length) }, async () => {
      while (next < jobs.length) {
        const { skill, file, url } = jobs[next++];
        try {
          const content = await fetchVendorFile(url);
          const mime = IMAGE_MIME[extOf(file.path)];
          const list = bySkill.get(skill) ?? [];
          list.push({
            path: `appPackage/${skill.folder}/${file.path.replace(/^files\//, "")}`,
            ...content,
            ...(mime && content.bytes ? { mime } : {}),
            origin: new URL(url, window.location.origin).href,
          });
          bySkill.set(skill, list);
        } catch {
          if (file.path === "files/SKILL.md") failed.add(skill);
        }
        onProgress?.({ done: ++done, total: jobs.length });
      }
    }),
  );

  const included: { skill: Skill; files: ScaffoldFile[] }[] = [];
  for (const [skill, list] of bySkill) {
    if (!failed.has(skill) && list.some((f) => f.path.endsWith("/SKILL.md"))) included.push({ skill, files: list });
  }
  return included;
}

const built = new Map<string, ScaffoldFile[]>();

/** Builds a WIQD / Microsoft 365 app package project for a catalog entry. */
export async function buildScaffold(plugin: Plugin, onProgress?: (p: BuildProgress) => void): Promise<ScaffoldFile[]> {
  const cacheKey = `${plugin.id}@${plugin.updated ?? ""}`;
  const cached = built.get(cacheKey);
  if (cached) return cached;

  const files: ScaffoldFile[] = [];
  const vendor = await fetchVendorSkills(plugin, onProgress);
  const vendorFiles = new Map(vendor.map((v) => [v.skill, v.files]));
  const name = plugin.name;
  const letter = plugin.name.charAt(0).toUpperCase();
  const color = colorFor(plugin.name);

  const mcpConnectors = plugin.connectors.filter((c) => c.mcpServerUrl);
  const registeredSkills = plugin.skills.slice(0, MAX_MANIFEST_SKILLS);

  const envVars: string[] = [];
  const connectors = mcpConnectors.map((c) => {
    const entry: Record<string, unknown> = { id: slug(c.id), displayName: c.displayName, description: clip(c.description, 4000) };
    let authorization: Record<string, string> = { type: "None" };
    if (c.authType === "OAuthPluginVault") {
      const variable = `${slug(c.id).toUpperCase().replace(/-/g, "_")}_OAUTH_REFERENCE_ID`;
      envVars.push(variable);
      authorization = { type: "OAuthPluginVault", referenceId: fx(`§{{${variable}}}`) };
    }
    entry.toolSource = { remoteMcpServer: { mcpServerUrl: c.mcpServerUrl, authorization } };
    return entry;
  });

  const validDomains = [
    ...new Set(
      mcpConnectors.flatMap((c) => {
        try {
          return [new URL(c.mcpServerUrl!).hostname];
        } catch {
          return [];
        }
      }),
    ),
  ];

  const manifest: Record<string, unknown> = {
    $schema: "https://developer.microsoft.com/en-us/json-schemas/teams/v1.31/MicrosoftTeams.schema.json",
    manifestVersion: "1.31",
    version: "1.0.0",
    id: fx("§{{TEAMS_APP_ID}}"),
    developer: {
      name: "Your Name",
      websiteUrl: "https://www.example.com",
      privacyUrl: "https://www.example.com/privacy",
      termsOfUseUrl: "https://www.example.com/terms",
    },
    icons: { color: "color.png", outline: "outline.png" },
    name: { short: clip(name, 24) + fx("§{{APP_NAME_SUFFIX}}"), full: clip(name, 100) },
    description: {
      short: clip(plugin.shortDescription, 80),
      full: clip(
        plugin.description && plugin.description !== plugin.shortDescription
          ? plugin.description
          : `${plugin.shortDescription} Brings ${plugin.name} to Microsoft Copilot.`,
        4000,
      ),
    },
    accentColor: color,
    permissions: ["identity", "messageTeamMembers"],
    validDomains,
    ...(connectors.length ? { agentConnectors: connectors } : {}),
    ...(plugin.skills.length ? { agentSkills: registeredSkills.map((s) => ({ folder: s.folder })) } : {}),
  };

  const communitySkills = vendor.filter((v) => v.skill.author);
  const community: Community | null = communitySkills.length
    ? { count: communitySkills.length, author: communitySkills[0].skill.author! }
    : null;

  const scriptEntries = vendor
    .map((v) => ({
      skill: v.skill.name,
      paths: v.files.map((f) => f.path.replace(`appPackage/${v.skill.folder}/`, "")).filter(isScript),
    }))
    .filter((e) => e.paths.length > 0);
  const scriptsMd = scriptEntries.length ? scriptsMarkdown(scriptEntries) : "";

  files.push({
    path: "README.md",
    text: readme(plugin, `${slug(plugin.name)}-plugin`, envVars, vendor.length, scriptsMd, community),
  });
  if (vendor.length) {
    files.push({
      path: "NOTICE.md",
      text: notice(plugin, vendor.map((v) => ({ skill: v.skill, count: v.files.length })), scriptsMd, community),
    });
  }
  files.push({ path: "m365agents.yml", text: PROVISION_STEPS(name, crypto.randomUUID()) });
  files.push({ path: "m365agents.local.yml", text: PROVISION_STEPS(name) });
  files.push({
    path: ".gitignore",
    text: "# Toolkit files\nenv/.env.*.user\nenv/.env.local\n.localConfigs\nappPackage/build\n\n# dependencies\nnode_modules/\n\n# misc\n.env\n.deployment\n.DS_Store\n",
  });
  files.push({
    path: "env/.env.dev",
    text: `# Committed to git by default. Do not put secrets here.\nTEAMSFX_ENV=dev\nAPP_NAME_SUFFIX=-dev\nAGENT_SCOPE=shared\nTEAMS_APP_ID=\n`,
  });
  files.push({ path: "env/.env.local", text: "TEAMSFX_ENV=local\nAPP_NAME_SUFFIX=local\nAGENT_SCOPE=shared\nTEAMS_APP_ID=\n" });
  files.push({
    path: "env/.env.dev.user.sample",
    text: `# Copy to env/.env.dev.user (gitignored). Never commit the real file.\n${
      envVars.length
        ? "# OAuth client registration ID from the Teams Developer Portal (Tools > OAuth client registration).\n" +
          envVars.map((v) => `${v}=`).join("\n") + "\n"
        : "# No connector in this project needs a secret reference.\n"
    }`,
  });
  files.push({ path: "appPackage/manifest.json", text: json(manifest) });
  files.push({ path: "appPackage/color.png", bytes: await drawIcon(192, "color", letter, color), mime: "image/png" });
  files.push({ path: "appPackage/outline.png", bytes: await drawIcon(32, "outline", letter, color), mime: "image/png" });
  for (const s of plugin.skills) {
    const published = vendorFiles.get(s);
    if (published) files.push(...published);
    else files.push({ path: `appPackage/${s.folder}/SKILL.md`, text: skillStub(s.name, s.description) });
  }

  const sorted = files.sort((a, b) => a.path.localeCompare(b.path));
  built.set(cacheKey, sorted);
  return sorted;
}

export function zipScaffold(files: ScaffoldFile[], rootFolder: string): Blob {
  const entries: Record<string, Uint8Array> = {};
  for (const f of files) entries[`${rootFolder}/${f.path}`] = f.bytes ?? strToU8(f.text ?? "");
  const zipped = zipSync(entries, { level: 6 });
  return new Blob([zipped.buffer as ArrayBuffer], { type: "application/zip" });
}
