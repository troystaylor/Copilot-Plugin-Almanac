// Real-browser accessibility audit of the local preview (npm run preview), using the installed Microsoft Edge.
// One-off tool, not part of CI: needs `npm i --no-save playwright-core` (axe-core is already a devDependency).
// Checks axe rules (including colour contrast and target size) on the main pages at 1280, 768, 375 and 320 px, and horizontal overflow.
// Run: node tools/a11y-audit.cjs   (BASE=http://localhost:4173 by default)
// One-off accessibility and mobile audit of the local preview, using the installed Microsoft Edge.
const { chromium } = require("playwright-core");
const fs = require("node:fs");
const axeSource = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8");

const BASE = process.env.BASE ?? "http://localhost:4173";
const VIEWPORTS = [
  { name: "desktop 1280", width: 1280, height: 800 },
  { name: "tablet 768", width: 768, height: 1024 },
  { name: "phone 375", width: 375, height: 667 },
  { name: "reflow 320", width: 320, height: 640 },
];

const pages = [
  { name: "home", path: "/", ready: "text=Find your next plugin" },
  { name: "home (dialog open)", path: "/", ready: "text=Find your next plugin", act: async (p) => { await p.getByRole("button", { name: "Weekly digest" }).click(); await p.getByRole("dialog").waitFor(); } },
  { name: "home (Removed pill)", path: "/", ready: "text=Find your next plugin", act: async (p) => { await p.getByRole("button", { name: /^Removed/ }).click(); } },
  { name: "plugin: salesforce", path: "/plugins/salesforce/", ready: "role=heading[level=1]" },
  { name: "plugin: 13f-ai", path: "/plugins/13f-ai/", ready: "role=heading[level=1]" },
  { name: "removed plugin", path: "/plugins/office-365-groups/", ready: "role=heading[level=1]" },
  { name: "privacy", path: "/privacy/", ready: "text=Privacy" },
  { name: "subscribed", path: "/subscribed/", ready: "text=subscri" },
];

(async () => {
  const browser = await chromium.launch({ executablePath: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", headless: true });
  const seen = new Map();
  const overflows = [];
  for (const vp of VIEWPORTS) {
    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, hasTouch: vp.width < 800 });
    for (const pg of pages) {
      const page = await context.newPage();
      await page.goto(BASE + pg.path, { waitUntil: "networkidle" });
      await page.locator(pg.ready).first().waitFor({ timeout: 15000 }).catch(() => {});
      if (pg.act) await pg.act(page).catch((e) => console.log(`  (could not run action for ${pg.name}: ${e.message.split("\n")[0]})`));
      await page.waitForTimeout(500);
      const overflow = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, inner: window.innerWidth }));
      if (overflow.scroll > overflow.inner + 1) overflows.push(`${pg.name} @ ${vp.name}: page is ${overflow.scroll}px wide in a ${overflow.inner}px window`);
      await page.addScriptTag({ content: axeSource });
      const results = await page.evaluate(async () => {
        const r = await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"] } });
        return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.map((n) => ({ target: n.target.join(" "), html: n.html.slice(0, 140), summary: (n.failureSummary || "").split("\n").slice(1, 3).join(" ") })) }));
      });
      for (const v of results) {
        const key = `${v.id}`;
        const entry = seen.get(key) ?? { ...v, where: new Set(), samples: new Map() };
        entry.where.add(`${pg.name} @ ${vp.name.split(" ")[0]}`);
        for (const n of v.nodes) if (!entry.samples.has(n.target)) entry.samples.set(n.target, n);
        seen.set(key, entry);
      }
      await page.close();
    }
    await context.close();
  }
  await browser.close();

  console.log(`\n=== Horizontal overflow (${overflows.length}) ===`);
  overflows.forEach((o) => console.log(" ", o));
  console.log(`\n=== axe violations (${seen.size} rules) ===`);
  for (const v of [...seen.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    console.log(`\n[${v.impact}] ${v.id}: ${v.help}`);
    console.log(`  on: ${[...v.where].slice(0, 6).join("; ")}${v.where.size > 6 ? ` (+${v.where.size - 6} more)` : ""}`);
    for (const n of [...v.samples.values()].slice(0, 3)) console.log(`  - ${n.target}\n    ${n.html}\n    ${n.summary}`);
  }
})().catch((e) => { console.error(e); process.exit(1); });
