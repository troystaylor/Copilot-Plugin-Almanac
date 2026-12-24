const { app } = require("@azure/functions");
const store = require("../lib/store");
const { html, redirect, escapeHtml, BUTTON } = require("../lib/http");
const { parsePicks, namesFor } = require("../lib/picks");
const { describeChoice } = require("../lib/digest");
const { guardedLink } = require("../lib/guard");

const EXPIRES_MS = 7 * 24 * 60 * 60 * 1000;

// GET only shows a page with a button, because mail scanners open every link in a message and must not be able to
// confirm a signup nobody asked for. POST confirms.
app.http("confirm", {
  methods: ["GET", "POST"],
  authLevel: "anonymous",
  route: "confirm",
  handler: guardedLink("Confirming a subscription", async (request) => {
    const id = request.query.get("e") ?? "";
    const token = request.query.get("t") ?? "";
    const subscriber = /^[0-9a-f]{32}$/.test(id) ? await store.getSubscriber(id) : null;
    if (!subscriber || !store.sameToken(subscriber.confirmToken, token)) return redirect("/subscription-problem/");
    if (subscriber.status === "confirmed") return redirect("/subscribed/");
    if (Date.now() - Date.parse(subscriber.lastConfirmationSentAt) > EXPIRES_MS) return redirect("/subscription-problem/");

    if (request.method === "GET") {
      const picks = parsePicks(subscriber.plugins);
      const choice = describeChoice(picks.length ? await namesFor(picks) : [], picks.length);
      return html(
        200,
        `<h1 style="font-size:22px">Confirm your subscription</h1><p>${escapeHtml(subscriber.email)} will get the Copilot Plugin Almanac weekly email on Sundays.</p><p>${escapeHtml(choice)}</p><form method="post"><button type="submit" style="${BUTTON}">Confirm subscription</button></form><p style="margin-top:28px;color:#605e5c">Didn't ask for this? Close this page and nothing will be sent.</p>`,
      );
    }

    await store.saveSubscriber({
      rowKey: id,
      status: "confirmed",
      confirmedAt: new Date().toISOString(),
      confirmToken: "",
    });
    return redirect("/subscribed/");
  }),
});
