const { app } = require("@azure/functions");
const store = require("../lib/store");
const { redirect } = require("../lib/http");
const { guardedLink } = require("../lib/guard");

const EXPIRES_MS = 7 * 24 * 60 * 60 * 1000;

app.http("confirm", {
  methods: ["GET"],
  authLevel: "anonymous",
  route: "confirm",
  handler: guardedLink("Confirming a subscription", async (request) => {
    const id = request.query.get("e") ?? "";
    const token = request.query.get("t") ?? "";
    const subscriber = /^[0-9a-f]{32}$/.test(id) ? await store.getSubscriber(id) : null;
    if (!subscriber || !store.sameToken(subscriber.confirmToken, token)) return redirect("/subscription-problem/");
    if (subscriber.status === "confirmed") return redirect("/subscribed/");
    if (Date.now() - Date.parse(subscriber.lastConfirmationSentAt) > EXPIRES_MS) return redirect("/subscription-problem/");

    await store.saveSubscriber({
      rowKey: id,
      status: "confirmed",
      confirmedAt: new Date().toISOString(),
      confirmToken: "",
    });
    return redirect("/subscribed/");
  }),
});
