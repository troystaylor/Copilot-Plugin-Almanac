import { AlmanacError } from './errors.mjs';
import { VERSION } from './config.mjs';

const NETWORK_HINTS = [
  'Check your network connection and any proxy or firewall settings.',
  'If the site address changed, set ALMANAC_BASE_URL.'
];

function describeNetworkFailure(error, url, config) {
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
    return new AlmanacError(
      'ALMANAC_TIMEOUT',
      `Timed out after ${Math.round(config.timeoutMs / 1000)}s waiting for ${url}.`,
      { details: [['URL', url]], remediation: [...NETWORK_HINTS, 'Raise the limit with ALMANAC_TIMEOUT_MS if the connection is slow.'] }
    );
  }
  const cause = error?.cause?.code ?? error?.code ?? '';
  const reason = error?.cause?.message ?? error?.message ?? 'unknown network error';
  return new AlmanacError(
    'ALMANAC_UNREACHABLE',
    `Could not reach ${new URL(url).host}${cause ? ` (${cause})` : ''}.`,
    { details: [['URL', url], ['Reason', reason]], remediation: NETWORK_HINTS }
  );
}

const TRANSIENT_CODES = new Set(['UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_SOCKET', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN']);

function isTransient(error) {
  return (
    error?.name === 'TimeoutError' ||
    error?.name === 'AbortError' ||
    TRANSIENT_CODES.has(error?.cause?.code ?? error?.code)
  );
}

const MAX_ATTEMPTS = 3;

/**
 * Fetches `path` under the configured base URL and parses it as JSON.
 * Every failure is mapped to an AlmanacError with a user-facing message.
 * A transient network failure (timeout, reset) is retried up to twice.
 */
export async function fetchJson(config, path, { method = 'GET', fetchImpl = globalThis.fetch } = {}) {
  const url = `${config.baseUrl}${path}`;
  const send = () =>
    fetchImpl(url, {
      method,
      redirect: 'follow',
      headers: { accept: 'application/json', 'user-agent': `wiqd-almanac/${VERSION}` },
      signal: AbortSignal.timeout(config.timeoutMs)
    });

  let response;
  let text = '';
  for (let attempt = 1; ; attempt += 1) {
    try {
      response = await send();
      if (response.ok && method !== 'HEAD') text = await response.text();
      break;
    } catch (error) {
      if (attempt < MAX_ATTEMPTS && isTransient(error)) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 250));
        continue;
      }
      throw describeNetworkFailure(error, url, config);
    }
  }

  if (!response.ok) {
    throw new AlmanacError('ALMANAC_HTTP_ERROR', `${new URL(url).host} answered HTTP ${response.status} for ${path}.`, {
      details: [['URL', url], ['Status', `${response.status} ${response.statusText ?? ''}`.trim()]],
      remediation: response.status >= 500
        ? ['The Almanac may be temporarily unavailable. Try again in a few minutes.']
        : ['Check ALMANAC_BASE_URL points at a Copilot Plugin Almanac site.']
    });
  }
  if (method === 'HEAD') return { status: response.status };

  try {
    return JSON.parse(text);
  } catch {
    throw new AlmanacError('ALMANAC_BAD_RESPONSE', `${path} is not valid JSON.`, {
      details: [['URL', url]],
      remediation: ['Check ALMANAC_BASE_URL points at a Copilot Plugin Almanac site.']
    });
  }
}


function requireShape(condition, path, url) {
  if (!condition) {
    throw new AlmanacError('ALMANAC_BAD_RESPONSE', `${path} does not have the expected shape.`, {
      details: [['URL', url]],
      remediation: ['The Almanac data format may have changed. Update this extension, or report the problem.']
    });
  }
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function normalizePlugin(raw, removed) {
  return {
    ...raw,
    slug: String(raw.slug ?? ''),
    name: String(raw.name ?? raw.slug ?? ''),
    publisher: String(raw.publisher ?? ''),
    publisherType: String(raw.publisherType ?? ''),
    shortDescription: String(raw.shortDescription ?? ''),
    description: String(raw.description ?? ''),
    tags: Array.isArray(raw.tags) ? raw.tags.map(String) : [],
    connectors: Array.isArray(raw.connectors) ? raw.connectors.filter(isObject) : [],
    skills: Array.isArray(raw.skills) ? raw.skills.filter(isObject) : [],
    versionHistory: Array.isArray(raw.versionHistory) ? raw.versionHistory.filter(isObject) : [],
    removedInfo: isObject(raw.removed) ? raw.removed : null,
    removed: Boolean(removed)
  };
}

/** Loads /data/catalog.json. Removed plugins are returned separately. */
export async function loadCatalog(config, options) {
  const path = '/data/catalog.json';
  const catalog = await fetchJson(config, path, options);
  requireShape(isObject(catalog) && Array.isArray(catalog.plugins), path, `${config.baseUrl}${path}`);
  const usable = (list) => list.filter((entry) => isObject(entry) && entry.slug);
  return {
    generatedAt: catalog.generatedAt ?? null,
    plugins: usable(catalog.plugins).map((entry) => normalizePlugin(entry, false)),
    removed: usable(Array.isArray(catalog.removed) ? catalog.removed : []).map((entry) => normalizePlugin(entry, true))
  };
}

/** Loads /archive/changes.json (oldest entry first). */
export async function loadChanges(config, options) {
  const path = '/archive/changes.json';
  const changes = await fetchJson(config, path, options);
  requireShape(Array.isArray(changes), path, `${config.baseUrl}${path}`);
  return changes.filter((entry) => isObject(entry) && /^\d{4}-\d{2}-\d{2}$/.test(String(entry.date ?? '')));
}

/** Loads /archive/popularity.json and returns an ordered list of slugs, most popular first. */
export async function loadPopularity(config, options) {
  const path = '/archive/popularity.json';
  const popularity = await fetchJson(config, path, options);
  requireShape(isObject(popularity), path, `${config.baseUrl}${path}`);
  const ranked = [];
  for (const list of [popularity.top, popularity.order]) {
    for (const slug of Array.isArray(list) ? list : []) {
      if (typeof slug === 'string' && !ranked.includes(slug)) ranked.push(slug);
    }
  }
  return { generatedAt: popularity.generatedAt ?? null, days: popularity.days ?? null, ranked };
}

export function pluginPageUrl(config, plugin) {
  return `${config.baseUrl}/plugins/${encodeURIComponent(plugin.slug)}/`;
}
