const { app } = require("@azure/functions");
const config = require("../lib/config");
const store = require("../lib/store");
const { html, redirect } = require("../lib/http");
const { guardedPage } = require("../lib/guard");

async function verified(id, token) {
  const subscriber = /^[0-9a-f]{32}$/.test(id ?? "") ? await store.getSubscriber(id) : null;
  return subscriber && store.sameToken(subscriber.unsubToken, token) ? subscriber : null;
}

// GET only shows a page with a button, because mail scanners open every link in a message and must not be able to
// unsubscribe someone. POST does the work, from that button or from a mail app's one-click Unsubscribe (RFC 8058).
app.http("unsubscribe", {
  methods: ["GET", "POST"],
  authLevel: "anonymous",
  route: "unsubscribe",
  handler: guardedPage("Unsubscribing", async (request) => {
    const id = request.query.get("e");
    const token = request.query.get("t");
    const subscriber = await verified(id, token);

    if (request.method === "GET") {
      if (!subscriber) return redirect("/subscription-problem/");
      return html(
        200,
        `<h1 style="font-size:22px">Unsubscribe from the weekly digest?</h1><p>${escapeHtml(subscriber.email)} will stop getting the Copilot Plugin Almanac weekly digest.</p><form method="post"><button type="submit" style="background:#0f6cbd;color:#fff;border:0;padding:10px 18px;border-radius:4px;font-size:15px;cursor:pointer">Unsubscribe</button></form><p style="margin-top:28px;color:#605e5c">Want your address erased too? Unsubscribing keeps it on a do-not-email list so you are not added again by mistake. Erasing removes it completely.</p><form method="post"><input type="hidden" name="action" value="delete"><button type="submit" style="background:none;color:#0f6cbd;border:1px solid #0f6cbd;padding:8px 16px;border-radius:4px;font-size:14px;cursor:pointer">Unsubscribe and erase my address</button></form><p style="margin-top:24px"><a href="${config.site()}/">Back to the site</a></p>`,
      );
    }

    if (!subscriber) return html(400, "<p>That unsubscribe link isn't valid.</p>");
    const form = new URLSearchParams(await request.text());
    if (form.get("action") === "delete") {
      await store.eraseSubscriber(id);
      return redirect("/deleted/");
    }
    if (subscriber.status !== "unsubscribed") {
      await store.saveSubscriber({ rowKey: id, status: "unsubscribed", unsubscribedAt: new Date().toISOString() });
    }
    // Mail apps send the one-click form and expect a plain success, not a redirect.
    if (form.get("List-Unsubscribe") === "One-Click") return { status: 200, body: "Unsubscribed." };
    return redirect("/unsubscribed/");
  }),
});

function escapeHtml(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
