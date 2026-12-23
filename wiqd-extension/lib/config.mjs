import { readFileSync } from 'node:fs';
import { AlmanacError, EXIT } from './errors.mjs';

export const DEFAULT_BASE_URL = 'https://pluginalmanac.com';
export const DEFAULT_TIMEOUT_MS = 15000;

export const VERSION = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8')
).version;

/**
 * Reads ALMANAC_BASE_URL and ALMANAC_TIMEOUT_MS. A malformed value is a
 * configuration error (exit 2) rather than a user-input error.
 */
export function resolveConfig(env = process.env) {
  const rawBase = (env.ALMANAC_BASE_URL ?? '').trim() || DEFAULT_BASE_URL;
  let parsed;
  try {
    parsed = new URL(rawBase);
  } catch {
    parsed = null;
  }
  if (!parsed || !['http:', 'https:'].includes(parsed.protocol)) {
    throw new AlmanacError('ALMANAC_BASE_URL_INVALID', `ALMANAC_BASE_URL is not a valid http(s) URL: ${rawBase}`, {
      exitCode: EXIT.CONFIG,
      remediation: [`Set ALMANAC_BASE_URL to a URL such as ${DEFAULT_BASE_URL}, or unset it to use the default.`]
    });
  }
  const baseUrl = parsed.href.replace(/\/+$/, '');

  const rawTimeout = (env.ALMANAC_TIMEOUT_MS ?? '').trim();
  let timeoutMs = DEFAULT_TIMEOUT_MS;
  if (rawTimeout) {
    timeoutMs = Number(rawTimeout);
    if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
      throw new AlmanacError('ALMANAC_TIMEOUT_INVALID', `ALMANAC_TIMEOUT_MS must be a positive integer (milliseconds): ${rawTimeout}`, {
        exitCode: EXIT.CONFIG
      });
    }
  }
  return { baseUrl, timeoutMs };
}
