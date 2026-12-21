// Sending mail through Azure Communication Services, signed in as the Function app's managed identity.
const { DefaultAzureCredential } = require("@azure/identity");
const config = require("./config");

const credential = new DefaultAzureCredential();
const API_VERSION = "2023-03-31";

/**
 * Sends one message. `headers` carries the List-Unsubscribe headers that mail apps use for their Unsubscribe button.
 * Rate limits (429) are retried after the pause the service asks for.
 */
async function send({ to, subject, html, text, headers }) {
  for (let attempt = 1; ; attempt++) {
    const { token } = await credential.getToken("https://communication.azure.com/.default");
    const r = await fetch(`${config.acsEndpoint()}/emails:send?api-version=${API_VERSION}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        senderAddress: config.mailFrom(),
        content: { subject, plainText: text, html },
        recipients: { to: [{ address: to }] },
        // The sender address has no mailbox, so replies go to the person who runs the Almanac.
        replyTo: [{ address: config.contactEmail(), displayName: "Copilot Plugin Almanac" }],
        ...(headers ? { headers } : {}),
      }),
    });
    if (r.status === 202) return;
    if (r.status === 429 && attempt < 6) {
      const wait = Number(r.headers.get("retry-after")) || 15;
      await new Promise((res) => setTimeout(res, Math.min(wait, 90) * 1000));
      continue;
    }
    throw new Error(`Email send failed: ${r.status} ${(await r.text()).slice(0, 300)}`);
  }
}

module.exports = { send };
