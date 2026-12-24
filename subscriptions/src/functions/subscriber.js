const { app } = require("@azure/functions");
const store = require("../lib/store");
const { parsePicks } = require("../lib/picks");
const { guardedOps } = require("../lib/guard");

// Owner-only lookup and erasure by email address (needs the function key), for checking the list and for access and
// erasure requests that arrive by email. GET returns what is held about the address; DELETE removes the row completely.
app.http("subscriber", {
  methods: ["GET", "DELETE"],
  authLevel: "function",
  route: "ops/subscriber",
  handler: guardedOps("Subscriber lookup", async (request) => {
    const email = (request.query.get("email") ?? "").trim().toLowerCase();
    if (!email) return { status: 400, jsonBody: { error: "Pass ?email=" } };
    const id = store.idFor(email);
    const row = await store.getSubscriber(id);
    if (request.method === "DELETE") {
      const counted = await store.eraseSubscriber(id);
      return { status: 200, jsonBody: { erased: Boolean(row), countedAsUnsubscribed: counted } };
    }
    const held = Object.fromEntries(["status", "createdAt", "consentVersion", "consentAt", "confirmedAt", "unsubscribedAt", "preferencesChangedAt"].map((k) => [k, row?.[k] ?? null]));
    return { status: 200, jsonBody: { exists: Boolean(row), ...held, plugins: parsePicks(row?.plugins) } };
  }),
});
