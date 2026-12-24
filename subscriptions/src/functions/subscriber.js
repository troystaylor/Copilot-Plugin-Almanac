const { app } = require("@azure/functions");
const store = require("../lib/store");
const { guardedOps } = require("../lib/guard");

// Owner-only lookup and erasure by email address (needs the function key), for checking the list and for erasure requests
// that arrive by email. GET reports whether a row exists and its status; DELETE removes the row completely.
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
    return { status: 200, jsonBody: { exists: Boolean(row), status: row?.status ?? null, confirmedAt: row?.confirmedAt ?? null, unsubscribedAt: row?.unsubscribedAt ?? null } };
  }),
});
