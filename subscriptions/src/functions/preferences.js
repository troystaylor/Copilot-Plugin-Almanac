const { app } = require("@azure/functions");
const config = require("../lib/config");
const store = require("../lib/store");
const { html, redirect, escapeHtml, BUTTON } = require("../lib/http");
const { MAX_PICKS, parsePicks, storePicks, pluginIndex, known } = require("../lib/picks");
const { describeChoice } = require("../lib/digest");
const { guardedPage } = require("../lib/guard");

const byName = (a, b) => a.name.localeCompare(b.name);

const box = (p, checked) =>
  `<label class="p" style="display:block;margin:6px 0"><input type="checkbox" name="plugin" value="${escapeHtml(p.id)}"${checked ? " checked" : ""}> ${escapeHtml(p.name)} <span style="color:#605e5c">by ${escapeHtml(p.publisher)}${p.removed ? " (removed from the catalog)" : ""}</span></label>`;

// Narrows the long list as you type, and switches to "only these" when a box is ticked. The form works without it.
const SCRIPT = `<script>
document.getElementById("find").hidden = false;
document.getElementById("q").addEventListener("input", function () {
  var q = this.value.trim().toLowerCase();
  document.querySelectorAll("#others label").forEach(function (l) { l.style.display = l.textContent.toLowerCase().indexOf(q) < 0 ? "none" : "block"; });
});
document.querySelector("form").addEventListener("change", function (e) {
  if (e.target.name === "plugin" && e.target.checked) document.getElementById("picked").checked = true;
});
</script>`;

function page(email, index, ticked, mode, problem = "") {
  const chosen = ticked.map((id) => index.get(id)).filter(Boolean).sort(byName);
  const others = [...index.values()].filter((p) => !p.removed && !ticked.includes(p.id)).sort(byName);
  const radio = (value, label) =>
    `<label style="display:block;margin:6px 0"><input type="radio" name="mode" id="${value}" value="${value}"${mode === value ? " checked" : ""}> ${label}</label>`;
  return html(
    200,
    `<h1 style="font-size:22px">What should your weekly email include?</h1><p>For ${escapeHtml(email)}. Nothing changes until you select Save.</p>${problem ? `<p role="alert" style="color:#a4262c">${escapeHtml(problem)}</p>` : ""}<form method="post"><fieldset style="border:0;padding:0"><legend style="font-weight:600">Include</legend>${radio("all", "Everything that changed in the catalog")}${radio("picked", `Only the plugins ticked below, plus every brand-new plugin (up to ${MAX_PICKS})`)}</fieldset><p><button type="submit" style="${BUTTON}">Save</button></p>${chosen.length ? `<h2 style="font-size:17px">Your plugins</h2>${chosen.map((p) => box(p, true)).join("")}` : ""}<h2 style="font-size:17px">All plugins</h2><p id="find" hidden><label>Find a plugin <input type="search" id="q" style="padding:6px;width:100%;box-sizing:border-box"></label></p><div id="others">${others.map((p) => box(p, false)).join("")}</div><p><button type="submit" style="${BUTTON}">Save</button></p></form><p style="color:#605e5c">Your choice is stored with your address. <a href="${config.site()}/privacy/">Privacy</a> · <a href="${config.site()}/">Back to the site</a></p>${SCRIPT}`,
  );
}

const notice = (title, text) => html(200, `<h1 style="font-size:22px">${title}</h1><p>${text}</p><p><a href="${config.site()}/">Back to the site</a></p>`);

// Reached from the link in every email. GET shows the choices; only POST, from the Save button, changes anything.
app.http("preferences", {
  methods: ["GET", "POST"],
  authLevel: "anonymous",
  route: "preferences",
  handler: guardedPage("Changing preferences", async (request) => {
    const id = request.query.get("e");
    const subscriber = await store.subscriberByLink(id, request.query.get("t"));
    if (!subscriber) return request.method === "GET" ? redirect("/subscription-problem/") : html(400, "<p>That link isn't valid.</p>");
    if (subscriber.status !== "confirmed") return notice("You're not subscribed", "This address isn't subscribed, so there's nothing to change. You can sign up again from the site.");

    const index = await pluginIndex();
    const current = parsePicks(subscriber.plugins);

    if (request.method === "GET") {
      const added = known((request.query.get("add") ?? "").split(","), index);
      const ticked = [...new Set([...current, ...added])];
      const mode = request.query.get("all") === "1" || !ticked.length ? "all" : "picked";
      return page(subscriber.email, index, ticked, mode);
    }

    const form = new URLSearchParams(await request.text());
    // A plugin already chosen stays choosable after it leaves the catalog.
    const ticked = known(form.getAll("plugin"), index, (p) => !p.removed || current.includes(p.id));
    const mode = form.get("mode") === "picked" ? "picked" : "all";
    if (mode === "picked" && !ticked.length) return page(subscriber.email, index, ticked, mode, "Tick at least one plugin, or choose everything.");
    if (mode === "picked" && ticked.length > MAX_PICKS) return page(subscriber.email, index, ticked, mode, `Tick no more than ${MAX_PICKS} plugins, or choose everything.`);

    const picks = mode === "picked" ? ticked : [];
    await store.saveSubscriber({ rowKey: id, plugins: storePicks(picks), preferencesChangedAt: new Date().toISOString() });
    return notice("Saved", escapeHtml(describeChoice(picks.map((p) => index.get(p).name), picks.length)));
  }),
});
