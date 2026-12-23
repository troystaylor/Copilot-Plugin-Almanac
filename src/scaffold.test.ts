import Ajv from "ajv-draft-04";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "./fixtures/MicrosoftTeams.v1.31.schema.json";
import { buildScaffold, type ScaffoldFile } from "./scaffold";
import type { Plugin } from "./types";

// jsdom has no canvas, so give the icon drawing a minimal one that returns a PNG.
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
beforeEach(() => {
  HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: () => () => undefined, set: () => true })) as never;
  HTMLCanvasElement.prototype.toBlob = ((cb: (b: Blob | null) => void) => cb(new Blob([PNG], { type: "image/png" }))) as never;
  vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));
});
afterEach(() => vi.unstubAllGlobals());

const base = (over: Partial<Plugin>): Plugin => ({
  id: "P_1",
  name: "Sample Plugin",
  publisher: "Contoso",
  publisherType: "partner",
  shortDescription: "Does sample things.",
  description: "Does sample things for Microsoft Copilot users.",
  tags: [],
  connectors: [],
  skills: [],
  source: "graph",
  ...over,
});

const connector = (id: string, authType: string | null, url: string | null = `https://mcp.${id}.example/mcp`) => ({
  id,
  displayName: `${id} connector`,
  description: `${id} MCP server`,
  mcpServerUrl: url,
  authType,
});
const skill = (n: number) => ({ name: `skill-${n}`, description: `Skill number ${n}.`, folder: `skills/skill-${n}` });

const withSkills = (count: number) => Array.from({ length: count }, (_, i) => skill(i + 1));

const text = (files: ScaffoldFile[], path: string) => files.find((f) => f.path === path)?.text ?? "";
const paths = (files: ScaffoldFile[]) => files.map((f) => f.path);

/** The manifest with the template placeholders filled in the way the toolchain does before it checks the schema. */
function expanded(files: ScaffoldFile[]) {
  return JSON.parse(
    text(files, "appPackage/manifest.json")
      .replace('"${{TEAMS_APP_ID}}"', '"00000000-0000-4000-8000-000000000000"')
      .replaceAll("${{APP_NAME_SUFFIX}}", "-dev"),
  );
}

const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false });
const validate = ajv.compile(schema as object);

const PLUGINS: Record<string, Plugin> = {
  "connector with no sign-in": base({ connectors: [connector("open", "None")] }),
  "connector with OAuth and skills": base({ connectors: [connector("secure", "OAuthPluginVault")], skills: withSkills(3) }),
  "skills only": base({ skills: withSkills(2) }),
  "more skills than a manifest allows": base({ connectors: [connector("big", null)], skills: withSkills(25) }),
  "a connector without a server address": base({ connectors: [connector("custom", "OAuth", null)] }),
};

describe("generated project matches what wiqd plugin create writes", () => {
  it("has the files WIQD recognises a project by, and not the descriptor WIQD ignores", async () => {
    const files = await buildScaffold(PLUGINS["connector with OAuth and skills"]);
    for (const required of ["m365agents.yml", "m365agents.local.yml", "appPackage/manifest.json", "appPackage/color.png", "appPackage/outline.png", "env/.env.dev", "env/.env.local", ".gitignore", "README.md"]) {
      expect(paths(files)).toContain(required);
    }
    expect(paths(files)).not.toContain("wiqd.plugin.json");
    expect(text(files, "README.md")).not.toContain("wiqd.plugin.json");
  });

  it("uses the manifest version and schema WIQD currently writes", async () => {
    const manifest = JSON.parse(text(await buildScaffold(PLUGINS["skills only"]), "appPackage/manifest.json"));
    expect(manifest.manifestVersion).toBe("1.31");
    expect(manifest.$schema).toBe("https://developer.microsoft.com/en-us/json-schemas/teams/v1.31/MicrosoftTeams.schema.json");
  });

  for (const [label, plugin] of Object.entries(PLUGINS)) {
    it(`writes a manifest that validates against the Teams 1.31 schema: ${label}`, async () => {
      const manifest = expanded(await buildScaffold({ ...plugin, id: `P_${label}` }));
      const ok = validate(manifest);
      expect(validate.errors?.map((e) => `${e.instancePath} ${e.message}`) ?? []).toEqual([]);
      expect(ok).toBe(true);
    });
  }

  it("registers at most 20 skills and only connectors that have a server address", async () => {
    const manifest = expanded(await buildScaffold({ ...PLUGINS["more skills than a manifest allows"], id: "P_many" }));
    expect(manifest.agentSkills).toHaveLength(20);
    const none = expanded(await buildScaffold({ ...PLUGINS["a connector without a server address"], id: "P_none" }));
    expect(none.agentConnectors).toBeUndefined();
  });

  it("writes provision and publish steps, an environment folder and a project id, as WIQD does", async () => {
    const files = await buildScaffold({ ...PLUGINS["skills only"], id: "P_yml" });
    const main = text(files, "m365agents.yml");
    expect(main).toContain("environmentFolderPath: ./env");
    expect(main).toMatch(/^provision:/m);
    expect(main).toMatch(/^publish:/m);
    expect(main).toContain("scope: ${{AGENT_SCOPE}}");
    expect(main).toContain("scope: tenant");
    expect(main).toMatch(/^projectId: [0-9a-f-]{36}$/m);
    expect(main).toContain("name: Sample Plugin${{APP_NAME_SUFFIX}}");
    expect(text(files, "m365agents.local.yml")).not.toMatch(/projectId/);
    expect(text(files, "m365agents.local.yml")).toMatch(/^publish:/m);
  });

  it("gives every environment its scope, and ignores local and secret files", async () => {
    const files = await buildScaffold({ ...PLUGINS["connector with OAuth and skills"], id: "P_env" });
    expect(text(files, "env/.env.dev")).toContain("AGENT_SCOPE=shared");
    expect(text(files, "env/.env.local")).toContain("AGENT_SCOPE=shared");
    expect(text(files, ".gitignore")).toContain("env/.env.*.user");
    expect(text(files, "env/.env.dev.user.sample")).toContain("SECURE_OAUTH_REFERENCE_ID=");
    expect(JSON.stringify(files.map((f) => f.text ?? ""))).not.toContain("§{{");
  });

  it("tells the reader to use wiqd to validate, provision and share, with numbered steps in order", async () => {
    const withAuth = text(await buildScaffold({ ...PLUGINS["connector with OAuth and skills"], id: "P_r1" }), "README.md");
    const without = text(await buildScaffold({ ...PLUGINS["skills only"], id: "P_r2" }), "README.md");
    for (const readme of [withAuth, without]) {
      expect(readme).toContain("wiqd plugin validate --mode source --env dev");
      expect(readme).toContain("wiqd auth login --interactive");
      expect(readme).toContain("wiqd plugin provision --env dev");
      expect(readme).toContain("wiqd plugin share --env dev --scope users --email");
      expect(readme).toContain("https://microsoft.github.io/wiqd/getting-started/installation/");
    }
    const numbers = (s: string) => [...s.split("## Get started")[1].matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]));
    expect(numbers(withAuth)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(numbers(without)).toEqual([1, 2, 3, 4, 5]);
  });
});
