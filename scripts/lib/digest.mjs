// The daily digest: what changed in the catalog since the last sync, and the email that says so.
import { assignSlugs } from "./curated.mjs";
import { usDate, usDateTime } from "./dates.mjs";
import { getManagedIdentityToken } from "./azure-auth.mjs";

const SITE = "https://pluginalmanac.com";
const MAX_LISTED = 40;
const API_VERSION = "2023-03-31";

const esc = (s) =>
  String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const clip = (s, n) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length <= n ? t : `${t.slice(0, n - 1).trimEnd()}…`;
};
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

const skillNames = (p) => new Set(p.skills.map((s) => s.name));
const serverUrls = (p) => new Set(p.connectors.map((c) => c.mcpServerUrl ?? c.mcpUrlPattern).filter(Boolean));

/** A skill's text as the catalog shows it: its description and the size of each published file. The plugin's own description is deliberately not compared. */
const skillFingerprint = (s) => JSON.stringify([s.description ?? "", (s.files ?? []).map((f) => `${f.path}:${f.size}`)]);

/** Names of skills present before and after whose description or published files differ. */
function skillsEdited(before, after) {
  const old = new Map(before.skills.map((s) => [s.name, skillFingerprint(s)]));
  return after.skills.filter((s) => old.has(s.name) && old.get(s.name) !== skillFingerprint(s)).map((s) => s.name);
}

/** Why a plugin counts as updated, or an empty list when it doesn't. Plugin descriptions are left out because they change too often to be news. */
function reasonsChanged(before, after) {
  const reasons = [];
  if (before.version && after.version && before.version !== after.version) reasons.push(`version ${before.version} to ${after.version}`);
  const prevSkills = skillNames(before);
  const nextSkills = skillNames(after);
  const addedSkills = [...nextSkills].filter((s) => !prevSkills.has(s)).length;
  const removedSkills = [...prevSkills].filter((s) => !nextSkills.has(s)).length;
  if (addedSkills) reasons.push(`${plural(addedSkills, "skill")} added`);
  if (removedSkills) reasons.push(`${plural(removedSkills, "skill")} removed`);
  const edited = skillsEdited(before, after);
  if (edited.length) {
    const shown = edited.slice(0, 3).join(", ");
    reasons.push(`skill text changed (${shown}${edited.length > 3 ? ` and ${edited.length - 3} more` : ""})`);
  }
  const prevUrls = serverUrls(before);
  const nextUrls = serverUrls(after);
  if ([...nextUrls].some((u) => !prevUrls.has(u)) || [...prevUrls].some((u) => !nextUrls.has(u))) reasons.push("MCP server changed");
  if (reasons.length === 0 && before.updated && after.updated && before.updated !== after.updated) reasons.push(`republished, no change to version, skills or server (updated ${usDate(before.updated)} to ${usDate(after.updated)})`);
  return reasons;
}

/** New, updated and removed plugins between two catalogs. */
export function diffCatalogs(previous, next) {
  const before = new Map(previous.plugins.map((p) => [p.id, p]));
  const after = new Map(next.plugins.map((p) => [p.id, p]));
  const removedPlugins = [...before].filter(([id]) => !after.has(id)).map(([, p]) => p);
  const assigned = assignSlugs(next.plugins, removedPlugins);
  const slugs = new Map(assigned.live.map((p) => [p.id, p.slug]));
  const added = [];
  const updated = [];
  for (const [id, p] of after) {
    const old = before.get(id);
    if (!old) added.push({ plugin: p, slug: slugs.get(id) });
    else {
      const reasons = reasonsChanged(old, p);
      if (reasons.length) updated.push({ plugin: p, slug: slugs.get(id), reasons });
    }
  }
  const byName = (a, b) => a.plugin.name.localeCompare(b.plugin.name);
  return { added: added.sort(byName), updated: updated.sort(byName), removed: assigned.removed.sort((a, b) => a.name.localeCompare(b.name)) };
}

export const hasChanges = (d) => d.added.length + d.updated.length + d.removed.length > 0;

export function subjectFor(d, date) {
  const parts = [];
  if (d.added.length) parts.push(`${d.added.length} new`);
  if (d.updated.length) parts.push(`${d.updated.length} updated`);
  if (d.removed.length) parts.push(`${d.removed.length} removed`);
  return `Copilot Plugin Almanac: ${parts.join(", ")} (${usDate(date)})`;
}

function section(title, items, render) {
  if (items.length === 0) return { html: "", text: "" };
  const shown = items.slice(0, MAX_LISTED);
  const more = items.length - shown.length;
  const html = `<h2 style="font-size:16px;margin:24px 0 8px">${esc(title)} (${items.length})</h2><ul style="padding-left:20px;margin:0">${shown
    .map((i) => `<li style="margin:0 0 10px">${render(i).html}</li>`)
    .join("")}</ul>${more ? `<p style="color:#605e5c">and ${more} more on the site.</p>` : ""}`;
  const text = `${title} (${items.length})\n${shown.map((i) => `- ${render(i).text}`).join("\n")}${more ? `\n...and ${more} more on the site.` : ""}\n\n`;
  return { html, text };
}

const link = (p, slug) => `${SITE}/plugins/${slug}/`;

export function renderDigest(d, date, generatedAt) {
  const newItems = section("New plugins", d.added, ({ plugin: p, slug }) => ({
    html: `<a href="${link(p, slug)}"><strong>${esc(p.name)}</strong></a> by ${esc(p.publisher)}<br><span style="color:#605e5c">${esc(clip(p.shortDescription, 180))}</span>`,
    text: `${p.name} (${p.publisher}): ${link(p, slug)}\n  ${clip(p.shortDescription, 180)}`,
  }));
  const updatedItems = section("Updated plugins", d.updated, ({ plugin: p, slug, reasons }) => ({
    html: `<a href="${link(p, slug)}"><strong>${esc(p.name)}</strong></a> by ${esc(p.publisher)}<br><span style="color:#605e5c">${esc(reasons.join(", "))}</span>`,
    text: `${p.name} (${p.publisher}): ${reasons.join(", ")}\n  ${link(p, slug)}`,
  }));
  const removedItems = section("Removed plugins (kept on the site as history)", d.removed, (p) => ({
    html: `<a href="${SITE}/plugins/${p.slug}/">${esc(p.name)}</a> by ${esc(p.publisher)}`,
    text: `${p.name} (${p.publisher}): ${SITE}/plugins/${p.slug}/`,
  }));
  const footer = `Catalog generated ${usDateTime(generatedAt)}. This is an unofficial community reference. ${SITE}`;
  return {
    html: `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#201f1e;max-width:640px"><h1 style="font-size:20px;margin:0 0 4px">Copilot Plugin Almanac</h1><p style="margin:0;color:#605e5c">What changed in the catalog since the last sync.</p>${newItems.html}${updatedItems.html}${removedItems.html}<p style="margin-top:28px;color:#605e5c;font-size:12px">${esc(footer)}</p></div>`,
    text: `Copilot Plugin Almanac\nWhat changed in the catalog since the last sync.\n\n${newItems.text}${updatedItems.text}${removedItems.text}${footer}\n`,
  };
}

/**
 * Sends the email with Azure Communication Services, signed in as the job's managed identity.
 * The identity needs the "Communication and Email Service Owner" role on the Communication Services resource.
 */
export async function sendDigest({ endpoint, sender, recipients, subject, html, text }) {
  const { token } = await getManagedIdentityToken("https://communication.azure.com/");
  const r = await fetch(`${endpoint.replace(/\/$/, "")}/emails:send?api-version=${API_VERSION}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      senderAddress: sender,
      content: { subject, plainText: text, html },
      recipients: { to: recipients.map((address) => ({ address })) },
    }),
  });
  if (r.status !== 202) throw new Error(`Email send failed: ${r.status} ${(await r.text()).slice(0, 300)}`);
}
