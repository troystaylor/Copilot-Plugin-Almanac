const { app } = require("@azure/functions");
const config = require("../lib/config");
const store = require("../lib/store");
const mail = require("../lib/mail");
const { renderConfirmation, renderChangeRequest } = require("../lib/digest");
const { cors, json, visitorKey } = require("../lib/http");
const { MAX_PICKS, parsePicks, storePicks, pluginIndex, known, namesFor } = require("../lib/picks");
const { guarded } = require("../lib/guard");

const EMAIL = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/;
const COOLDOWN_MS = 10 * 60 * 1000;
const OK = {
  ok: true,
  message: "If that address can be subscribed, a confirmation email is on its way. Check your inbox and spam folder. If you're already subscribed, you'll get an email to approve any change to your plugins.",
};

/** An unconfirmed signup that asks again keeps the plugins from both requests, unless it now asks for everything. */
const merged = (current, requested) => (requested.length && current.length ? [...new Set([...current, ...requested])].slice(0, MAX_PICKS) : requested);

const recently = (when, now) => Boolean(when) && now - Date.parse(when) < COOLDOWN_MS;

app.http("subscribe", {
  methods: ["POST", "OPTIONS"],
  authLevel: "anonymous",
  route: "subscribe",
  handler: guarded("Signup", async (request, context) => {
    if (request.method === "OPTIONS") return { status: 204, headers: cors() };

    let body;
    try {
      body = await request.json();
    } catch {
      return json(400, { ok: false, message: "That request wasn't valid." });
    }

    // A hidden field that people never fill in. A bot that does gets the same answer as everyone else, and nothing happens.
    if (typeof body?.website === "string" && body.website.trim() !== "") return json(200, OK);

    const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
    if (email.length > 254 || !EMAIL.test(email)) return json(400, { ok: false, message: "Enter a valid email address." });

    const hour = new Date().toISOString().slice(0, 13);
    if (!(await store.withinLimit(`ip-${visitorKey(request)}-${hour}`, config.hourlyRequestsPerIp()))) {
      return json(429, { ok: false, message: "Too many attempts. Try again in an hour." });
    }

    // Chosen plugins, by catalog ID. None means everything.
    let requested = Array.isArray(body?.plugins) ? body.plugins : [];
    if (requested.length > MAX_PICKS) return json(400, { ok: false, message: `Choose up to ${MAX_PICKS} plugins, or choose everything.` });
    if (requested.length) {
      requested = known(requested, await pluginIndex());
      if (!requested.length) return json(400, { ok: false, message: "Those plugins aren't in the catalog. Reload the page and choose again." });
    }

    const id = store.idFor(email);
    const existing = await store.getSubscriber(id);
    const now = new Date();
    const current = parsePicks(existing?.plugins);

    /** Counts one email against this address and the daily total. Returns a response when it must not be sent. */
    const blocked = async () => {
      // Say the same thing as for any other signup, so nobody learns anything about the address.
      if (!(await store.withinLimit(store.addressKey(id, now), config.dailyEmailsPerAddress()))) return json(200, OK);
      if (await store.withinLimit(`confirm-${now.toISOString().slice(0, 10)}`, config.dailyConfirmationCap())) return null;
      context.warn("The daily confirmation email cap was reached.");
      return json(503, { ok: false, message: "Signups are busy right now. Please try again tomorrow." });
    };

    if (existing?.status === "confirmed") {
      const changes = current.length ? !requested.length || requested.some((p) => !current.includes(p)) : requested.length > 0;
      // Nothing is changed here: the owner of the address approves it from the email.
      if (!changes || recently(existing.lastChangeEmailAt, now)) return json(200, OK);
      const stop = await blocked();
      if (stop) return stop;
      await store.saveSubscriber({ rowKey: id, lastChangeEmailAt: now.toISOString() });
      const choice = requested.length ? `add=${requested.map(encodeURIComponent).join(",")}` : "all=1";
      const url = `${config.apiBase()}/api/preferences?e=${id}&t=${existing.unsubToken}&${choice}`;
      await mail.send({ to: email, ...renderChangeRequest(url, requested.length ? await namesFor(requested) : []) });
      return json(200, OK);
    }

    // Asked a moment ago: remember the newest choice, but don't send another email.
    if (existing?.status === "pending" && recently(existing.lastConfirmationSentAt, now)) {
      await store.saveSubscriber({ rowKey: id, plugins: storePicks(merged(current, requested)) });
      return json(200, OK);
    }

    const stop = await blocked();
    if (stop) return stop;
    const picks = existing?.status === "pending" ? merged(current, requested) : requested;

    // What the person agreed to is recorded with the signup: which wording they saw, and when. Confirmation by email follows.
    const consentVersion = typeof body?.consent === "string" ? body.consent.slice(0, 40) : "unknown";
    const confirmToken = store.token();
    await store.saveSubscriber({
      rowKey: id,
      email,
      status: "pending",
      confirmToken,
      // The unsubscribe token never changes, so an old email's link keeps working.
      unsubToken: existing?.unsubToken ?? store.token(),
      createdAt: existing?.createdAt ?? now.toISOString(),
      consentVersion,
      consentAt: now.toISOString(),
      lastConfirmationSentAt: now.toISOString(),
      plugins: storePicks(picks),
    });

    const message = renderConfirmation(`${config.apiBase()}/api/confirm?e=${id}&t=${confirmToken}`, picks.length ? await namesFor(picks) : [], picks.length);
    await mail.send({ to: email, ...message });
    return json(200, OK);
  }),
});
