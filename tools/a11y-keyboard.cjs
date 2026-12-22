// Keyboard probe of the local preview using Edge: tab order, opening a plugin card with Enter, focus after navigation,
// the signup dialog (focus trap, Escape, focus return), landmarks, skip link and 320 px reflow.
// One-off tool: needs `npm i --no-save playwright-core`. Run: node tools/a11y-keyboard.cjs
const { chromium } = require("playwright-core");
const BASE = "http://localhost:4173";
const desc = () => {
  const el = document.activeElement;
  if (!el || el === document.body) return "(body)";
  const name = el.getAttribute("aria-label") || el.textContent.trim().slice(0, 40);
  return `${el.tagName.toLowerCase()}${el.getAttribute("role") ? `[role=${el.getAttribute("role")}]` : ""} "${name}"`;
};
(async () => {
  const browser = await chromium.launch({ executablePath: "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", headless: true });
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage();
  await page.goto(BASE + "/", { waitUntil: "networkidle" });
  await page.locator("text=Find your next plugin").first().waitFor();

  console.log("--- tab order on the home page");
  for (let i = 0; i < 14; i++) { await page.keyboard.press("Tab"); console.log(String(i + 1).padStart(2), await page.evaluate(desc)); }

  console.log("--- can a plugin card be reached and opened from the keyboard?");
  let reached = false;
  for (let i = 0; i < 60 && !reached; i++) {
    await page.keyboard.press("Tab");
    const d = await page.evaluate(desc);
    if (/13F\.ai|A365|Notion|Egnyte/.test(d) && !/search/i.test(d)) { console.log("focused:", d); reached = true; }
  }
  if (reached) {
    await page.keyboard.press("Enter");
    await page.waitForTimeout(800);
    console.log("after Enter -> url:", page.url(), "| focus:", await page.evaluate(desc), "| title:", await page.title());
  } else console.log("no card received focus within 60 tabs");

  console.log("--- dialog by keyboard");
  await page.goto(BASE + "/", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Weekly digest" }).focus();
  await page.keyboard.press("Enter");
  await page.getByRole("dialog").waitFor();
  console.log("focus in dialog:", await page.evaluate(desc));
  for (let i = 0; i < 6; i++) { await page.keyboard.press("Tab"); console.log("  tab", await page.evaluate(desc)); }
  await page.keyboard.press("Escape");
  await page.waitForTimeout(500);
  console.log("after Escape, dialog open:", await page.getByRole("dialog").count(), "| focus:", await page.evaluate(desc));

  console.log("--- landmarks and skip link");
  console.log(await page.evaluate(() => JSON.stringify({ header: !!document.querySelector("header"), main: !!document.querySelector("main"), footer: !!document.querySelector("footer"), nav: !!document.querySelector("nav"), skip: !!document.querySelector("a[href='#main'], a.skip-link"), h1: document.querySelectorAll("h1").length, lang: document.documentElement.lang })));
  console.log("--- reduced motion / zoom: 400% equivalent");
  const small = await (await browser.newContext({ viewport: { width: 320, height: 256 } })).newPage();
  await small.goto(BASE + "/", { waitUntil: "networkidle" });
  await small.locator("text=Find your next plugin").first().waitFor();
  console.log(await small.evaluate(() => JSON.stringify({ scroll: document.documentElement.scrollWidth, inner: innerWidth })));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
