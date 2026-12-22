// Merges the curated admin-published connectors (public/curated/admin-published-connectors.json) into the
// catalog. Used by the build (scripts/prerender.mjs), so the browser receives one finished catalog.
//
// A plugin the catalog already has, matched by name, keeps its data and gains the documentation link. For
// entries read from Microsoft Learn, the curated entry also supplies fuller skill descriptions, the instruction
// files and the author. Entries the catalog lacks are added whole.

const slugOf = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Keeps the catalog's skills and their order, taking the curated description, files and author where both have a skill. */
function withFullerSkills(skills, curated) {
  if (!curated || curated.length === 0) return skills;
  const byName = new Map(curated.map((s) => [s.name, s]));
  const known = new Set(skills.map((s) => s.name));
  return [
    ...skills.map((s) => {
      const c = byName.get(s.name);
      return c ? { ...s, description: c.description, sourceUrl: c.sourceUrl, files: c.files, author: c.author } : s;
    }),
    ...curated.filter((s) => !known.has(s.name)),
  ];
}

/**
 * A plugin with no logo from the catalogs (Learn entries, and new plugins the public Catalog has not listed yet) uses
 * a file saved as public/curated/icons/<name>.png when there is one. <name> is the plugin name, lowercased, with runs
 * of other characters turned into hyphens.
 */
function withCuratedLogo(plugin, hasLogoFile) {
  if (plugin.iconUrl) return plugin;
  const file = `${slugOf(plugin.name)}.png`;
  return hasLogoFile(file) ? { ...plugin, iconUrl: `/curated/icons/${file}` } : plugin;
}

export function mergeCurated(catalog, curated, hasLogoFile = () => false) {
  const byName = new Map(catalog.plugins.map((p) => [p.name.toLowerCase(), p]));
  const plugins = [...catalog.plugins];
  const added = [];
  for (const c of curated) {
    const existing = byName.get(c.name.toLowerCase());
    if (existing) {
      plugins[plugins.indexOf(existing)] = {
        ...existing,
        docsUrl: c.docsUrl ?? existing.docsUrl,
        skills: existing.source === "learn" ? withFullerSkills(existing.skills, c.skills) : existing.skills,
      };
    } else {
      added.push(c);
    }
  }
  return {
    ...catalog,
    plugins: [...plugins, ...added]
      .map((p) => withCuratedLogo(p, hasLogoFile))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

/**
 * Gives every plugin a URL slug from its name. A name that more than one plugin shares gets the end of the
 * plugin's ID added, so each slug is unique and stays the same from build to build.
 */
export function addSlugs(plugins) {
  const counts = new Map();
  for (const p of plugins) counts.set(slugOf(p.name) || "plugin", (counts.get(slugOf(p.name) || "plugin") ?? 0) + 1);
  return plugins.map((p) => {
    const base = slugOf(p.name) || "plugin";
    const suffix = p.id.replace(/[^a-z0-9]/gi, "").toLowerCase().slice(-6);
    return { ...p, slug: counts.get(base) > 1 ? `${base}-${suffix}` : base };
  });
}

/**
 * Slugs for the live plugins first, so a removed plugin never changes a live address, then for the removed ones.
 * A removed plugin whose name is already taken gets the end of its ID added.
 */
export function assignSlugs(live, removed = []) {
  const withSlugs = addSlugs(live);
  const taken = new Set(withSlugs.map((p) => p.slug));
  const archived = removed.map((p) => {
    const base = slugOf(p.name) || "plugin";
    const slug = taken.has(base) ? `${base}-${p.id.replace(/[^a-z0-9]/gi, "").toLowerCase().slice(-6)}` : base;
    taken.add(slug);
    return { ...p, slug };
  });
  return { live: withSlugs, removed: archived };
}
