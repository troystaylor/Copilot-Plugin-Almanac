import { fetchJson } from '../client.mjs';

export const doctorSpec = { options: {}, positionals: { min: 0, max: 0, label: 'argument' } };

/** Confirms the Almanac site answers. Failures surface as AlmanacError (exit 1 or 2). */
export async function doctor(_options, ctx) {
  const started = Date.now();
  const { status } = await fetchJson(ctx.config, '/data/catalog.json', { ...ctx.http, method: 'HEAD' });
  const elapsedMs = Date.now() - started;
  return {
    data: { baseUrl: ctx.config.baseUrl, reachable: true, status, elapsedMs },
    view: { title: `${ctx.config.baseUrl} is reachable (${elapsedMs} ms)` }
  };
}
