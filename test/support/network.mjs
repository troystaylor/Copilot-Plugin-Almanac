// Helpers for tests that replace the network.

/** A Response whose `url` is set, as a real fetch would report after following redirects. */
export function reply(url, body, init = {}) {
  const isJson = body !== null && typeof body === "object" && !(body instanceof Uint8Array) && !(body instanceof ArrayBuffer);
  const response = new Response(isJson ? JSON.stringify(body) : body, {
    status: 200,
    ...init,
    headers: { ...(isJson ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) },
  });
  Object.defineProperty(response, "url", { value: url });
  return response;
}

/**
 * Runs `fn` with fetch replaced. `handler(url, init)` returns a Response, or undefined for an address nothing should be
 * asking for, which fails the test loudly. `calls` lists every request made.
 */
export async function withFetch(handler, fn) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input?.url ?? input);
    calls.push({ url, init });
    const response = await handler(url, init);
    if (!response) throw new Error(`Unexpected request: ${init.method ?? "GET"} ${url}`);
    return response;
  };
  try {
    return await fn(calls);
  } finally {
    globalThis.fetch = real;
  }
}

/** Sets environment variables for the duration of `fn`. */
export async function withEnv(vars, fn) {
  const before = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(before)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

/** The managed identity endpoint the Azure runtime provides. */
export const IDENTITY_ENV = { IDENTITY_ENDPOINT: "http://identity.test/token", IDENTITY_HEADER: "secret-header" };

export const identityReply = (url) => {
  if (!url.startsWith("http://identity.test/token")) return undefined;
  return reply(url, { access_token: "tok-123", expires_on: String(Math.floor(Date.now() / 1000) + 3600) });
};

/** A PNG header with the given size and `extra` filler bytes: enough for the code that checks signature and dimensions. */
export function png(width, height, extra = 8) {
  const bytes = new Uint8Array(24 + extra);
  bytes.set([0x89, 0x50, 0x4e, 0x47], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}
