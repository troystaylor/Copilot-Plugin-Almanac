// Token acquisition for scripts that run inside Azure Container Apps, using the job's managed identity.
// The platform sets IDENTITY_ENDPOINT and IDENTITY_HEADER when a managed identity is enabled.

export function managedIdentityAvailable() {
  return Boolean(process.env.IDENTITY_ENDPOINT && process.env.IDENTITY_HEADER);
}

/** Returns { token, expiresOn } for the given resource, for example https://graph.microsoft.com. */
export async function getManagedIdentityToken(resource) {
  if (!managedIdentityAvailable()) throw new Error("No managed identity is available in this environment.");
  const url = `${process.env.IDENTITY_ENDPOINT}?api-version=2019-08-01&resource=${encodeURIComponent(resource)}`;
  const r = await fetch(url, { headers: { "X-IDENTITY-HEADER": process.env.IDENTITY_HEADER } });
  if (!r.ok) throw new Error(`Managed identity token request failed: ${r.status}`);
  const body = await r.json();
  return { token: body.access_token, expiresOn: Number(body.expires_on) * 1000 };
}
