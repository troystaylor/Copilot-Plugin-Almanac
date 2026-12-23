// Related plugins, computed at build time from the catalog itself.
//
// Each plugin is a weighted bag of words taken from its name, categories, publisher, skill names and short description.
// Words that few plugins use count for more (inverse document frequency), and two plugins are related when their bags
// point the same way (cosine similarity). Nothing here calls a service, and the same catalog always gives the same answer.

const STOP = new Set(
  ("the and for with your you our from that this are can will has have its into over per via not all any new use used using more most " +
    "get gets make makes made how what when where who why which their them they there here about across after also been being between " +
    "both but each few other some such than then these those through under until very was were while within without would ask asks " +
    "copilot microsoft plugin plugins connector connectors mcp server servers skill skills agent agents data tools tool").split(/\s+/),
);

const words = (text) =>
  String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .split(" ")
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !STOP.has(w));

/** The plugin's words with a weight each: where a word appears decides how much it says about the plugin. */
function bagOf(p) {
  const bag = new Map();
  const add = (token, weight) => bag.set(token, (bag.get(token) ?? 0) + weight);
  for (const w of words(p.name)) add(w, 3);
  for (const t of p.tags ?? []) add(`tag:${t.toLowerCase()}`, 2);
  if (p.publisher) add(`pub:${p.publisher.toLowerCase()}`, 2);
  for (const s of p.skills ?? []) for (const w of words(s.name)) add(w, 1);
  for (const w of words(p.shortDescription)) add(w, 1);
  return bag;
}

/**
 * For each plugin, the slugs of the plugins most like it (`related`) and of other plugins from the same publisher
 * (`morePublisher`, newest update first). Plugins without a slug are skipped.
 */
/** A publisher with more plugins than this (Microsoft itself, for one) is too broad for "more from this publisher" to mean anything. */
const BROAD_PUBLISHER = 20;

export function computeRelated(plugins, { max = 6, minSimilarity = 0.08 } = {}) {
  const live = plugins.filter((p) => p.slug);
  const bags = live.map(bagOf);
  const docFreq = new Map();
  for (const bag of bags) for (const token of bag.keys()) docFreq.set(token, (docFreq.get(token) ?? 0) + 1);
  const publisherCount = new Map();
  for (const p of live) publisherCount.set(p.publisher, (publisherCount.get(p.publisher) ?? 0) + 1);
  const n = live.length;
  const idf = (token) => Math.log(1 + n / (docFreq.get(token) ?? 1));

  const vectors = bags.map((bag) => {
    const vec = new Map();
    let norm = 0;
    for (const [token, count] of bag) {
      const weight = count * idf(token);
      vec.set(token, weight);
      norm += weight * weight;
    }
    return { vec, norm: Math.sqrt(norm) || 1 };
  });

  // An inverted index so each plugin is only compared with plugins that share at least one word.
  const postings = new Map();
  vectors.forEach(({ vec }, i) => {
    for (const token of vec.keys()) {
      if (!postings.has(token)) postings.set(token, []);
      postings.get(token).push(i);
    }
  });

  const result = new Map();
  live.forEach((p, i) => {
    const scores = new Map();
    for (const [token, weight] of vectors[i].vec) {
      for (const j of postings.get(token)) {
        if (j !== i) scores.set(j, (scores.get(j) ?? 0) + weight * vectors[j].vec.get(token));
      }
    }
    const related = [...scores]
      .map(([j, dot]) => ({ j, similarity: dot / (vectors[i].norm * vectors[j].norm) }))
      .filter((r) => r.similarity >= minSimilarity)
      .sort((a, b) => b.similarity - a.similarity || live[a.j].name.localeCompare(live[b.j].name))
      .slice(0, max)
      .map((r) => live[r.j].slug);

    const morePublisher = p.publisher && publisherCount.get(p.publisher) <= BROAD_PUBLISHER
      ? live
          .filter((o) => o !== p && o.publisher === p.publisher)
          .sort((a, b) => String(b.updated ?? "").localeCompare(String(a.updated ?? "")) || a.name.localeCompare(b.name))
          .slice(0, max)
          .map((o) => o.slug)
      : [];

    result.set(p.slug, { related, morePublisher: morePublisher.filter((s) => !related.includes(s)) });
  });
  return result;
}
