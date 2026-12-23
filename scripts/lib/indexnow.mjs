// IndexNow tells Bing (and the other search engines that share the protocol, such as Yandex and Seznam) that a page has
// been added, changed or removed, so it is crawled in minutes instead of waiting for the next visit.
// https://www.indexnow.org/documentation
//
// The key below is public by design: the protocol proves the site is ours by finding the same key in
// https://pluginalmanac.com/<key>.txt (public/<key>.txt in this repo).

export const SITE = "https://pluginalmanac.com";
export const INDEXNOW_KEY = "021a45213fe6b96ad3cbb4299f79979a";
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
const MAX_URLS = 10_000;

const quiet = (reasons = []) => reasons.length > 0 && reasons.every((r) => r.startsWith("republished"));

/**
 * The pages one day's change-log entry touched: new, really updated (not just republished with nothing visible) and
 * removed plugins, plus the home page and the changelog page when any of them changed, since they list them.
 */
export function urlsForEntry(entry, site = SITE) {
  if (!entry) return [];
  const slugs = [
    ...entry.added.map((p) => p.slug),
    ...entry.updated.filter((p) => !quiet(p.reasons)).map((p) => p.slug),
    ...entry.removed.map((p) => p.slug),
  ];
  const pages = [...new Set(slugs.filter(Boolean))].map((s) => `${site}/plugins/${s}/`);
  return pages.length > 0 ? [`${site}/`, `${site}/changelog/`, ...pages] : [];
}

/** Sends the addresses to IndexNow. Resolves with how many were sent; throws with the status when it is refused. */
export async function submitToIndexNow(urls, { fetch = globalThis.fetch, site = SITE, key = INDEXNOW_KEY } = {}) {
  const urlList = urls.slice(0, MAX_URLS);
  if (urlList.length === 0) return { sent: 0 };
  const r = await fetch(INDEXNOW_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: new URL(site).host, key, keyLocation: `${site}/${key}.txt`, urlList }),
  });
  // 200 means received; 202 means received and the key is still being checked.
  if (r.status !== 200 && r.status !== 202) throw new Error(`IndexNow refused the submission: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return { sent: urlList.length, status: r.status };
}
