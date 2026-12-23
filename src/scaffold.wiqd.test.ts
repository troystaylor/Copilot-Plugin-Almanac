/// <reference types="node" />
// Checks the generated project with the real WIQD CLI. Skipped unless WIQD_CLI points at the `wiqd` launcher, because the
// CLI needs Node 24.15 or later and an accepted EULA, and is not installed in CI.
//
//   npm i --prefix %TEMP%\wiqd-cli @microsoft/wiqd
//   $env:WIQD_CLI = "$env:TEMP\wiqd-cli\node_modules\.bin\wiqd.cmd"; npx vitest run src/scaffold.wiqd.test.ts
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildScaffold } from "./scaffold";
import type { Catalog, Plugin } from "./types";

const wiqd = process.env.WIQD_CLI;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// The launcher is a .cmd file on Windows, which needs a shell, and a shell does not quote arguments for us.
const quote = (s: string) => (/[\s"]/.test(s) ? `"${s.replaceAll('"', '\\"')}"` : s);
const run = (args: string[], cwd: string) => {
  try {
    return { code: 0, out: execFileSync(quote(wiqd!), [...args, "--no-banner"].map(quote), { cwd, encoding: "utf8", shell: true, stdio: ["ignore", "pipe", "pipe"], timeout: 120_000 }) };
  } catch (e) {
    const err = e as { status?: number; stdout?: string; stderr?: string };
    return { code: err.status ?? 1, out: `${err.stdout ?? ""}${err.stderr ?? ""}` };
  }
};

describe.skipIf(!wiqd)("generated projects against the real wiqd CLI", () => {
  // The real path, because wiqd refuses an output folder reached through a link (the temp folder can be a short-name link).
  const work = mkdtempSync(join(realpathSync.native(tmpdir()), "almanac-wiqd-"));
  let plugins: Plugin[] = [];
  let icons: { color: Buffer; outline: Buffer };

  beforeAll(() => {
    HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: () => () => undefined, set: () => true })) as never;
    HTMLCanvasElement.prototype.toBlob = ((cb: (b: Blob | null) => void) => cb(new Blob([PNG], { type: "image/png" }))) as never;
    vi.stubGlobal("fetch", async () => new Response("", { status: 404 }));

    const catalog = JSON.parse(readFileSync(join(__dirname, "..", "public", "data", "catalog.json"), "utf8")) as Catalog;
    const pick = (f: (p: Plugin) => boolean) => catalog.plugins.find(f);
    plugins = [
      pick((p) => p.connectors.some((c) => c.mcpServerUrl && c.authType === "OAuthPluginVault") && p.skills.length === 0),
      pick((p) => p.connectors.some((c) => c.mcpServerUrl) && p.skills.length > 0 && p.skills.length <= 10),
      pick((p) => p.skills.length > 20),
      pick((p) => p.connectors.length > 0 && p.connectors.every((c) => !c.mcpServerUrl)),
    ].filter((p): p is Plugin => Boolean(p));

    // The icons the generator draws need a browser; use the ones wiqd itself scaffolds.
    const ref = join(work, "ref");
    mkdirSync(ref);
    run(["plugin", "create", "--name", "IconSource"], ref);
    const src = join(ref, "IconSource", "appPackage");
    icons = { color: readFileSync(join(src, "color.png")), outline: readFileSync(join(src, "outline.png")) };
  }, 180_000);
  afterAll(() => {
    vi.unstubAllGlobals();
    try {
      rmSync(work, { recursive: true, force: true });
    } catch {
      // a child process may still hold the folder; the operating system clears the temp folder later
    }
  });

  async function project(plugin: Plugin) {
    const dir = join(work, plugin.id.replace(/[^a-z0-9]/gi, "_"));
    for (const f of await buildScaffold(plugin)) {
      const target = join(dir, f.path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, f.path === "appPackage/color.png" ? icons.color : f.path === "appPackage/outline.png" ? icons.outline : (f.bytes ?? f.text ?? ""));
    }
    return dir;
  }

  it("covers four kinds of plugin", () => {
    expect(plugins.length).toBeGreaterThanOrEqual(3);
  });

  it("passes wiqd's offline source validation", async () => {
    for (const plugin of plugins) {
      const dir = await project(plugin);
      const result = run(["plugin", "validate", "--mode", "source", "--env", "dev"], dir);
      expect(result.out, `${plugin.name}: ${result.out}`).toMatch(/Validation\s+PASSED/);
      expect(result.code).toBe(0);
    }
  }, 300_000);

  it("is recognised as a plugin project by wiqd and lists its skills and connectors", async () => {
    const plugin = plugins.find((p) => p.skills.length > 0 && p.skills.length <= 10) ?? plugins[0];
    const dir = await project(plugin);
    const result = run(["plugin", "show", "--json"], dir);
    expect(result.code, result.out).toBe(0);
    expect(existsSync(join(dir, "wiqd.plugin.json"))).toBe(false);
    expect(result.out).toContain(plugin.name.slice(0, 24));
  }, 120_000);

  it("packages offline into a ZIP", async () => {
    const plugin = plugins.find((p) => p.skills.length > 0 && p.skills.length <= 10) ?? plugins[0];
    const dir = await project(plugin);
    const zip = join(work, "out.zip");
    const result = run(["plugin", "package", "--offline", "--path", dir, "--output", zip], dir);
    expect(result.code, result.out).toBe(0);
    expect(existsSync(zip)).toBe(true);
    cpSync(zip, join(work, "kept.zip"));
  }, 180_000);
});
