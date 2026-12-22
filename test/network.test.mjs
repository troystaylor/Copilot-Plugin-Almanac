import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getManagedIdentityToken, managedIdentityAvailable } from "../scripts/lib/azure-auth.mjs";
import { sendDigest } from "../scripts/lib/digest.mjs";
import { queryWorkspace, runReport } from "../scripts/lib/popularity.mjs";
import { addSkillSources } from "../scripts/lib/skill-sources.mjs";
import { addSiteIcons, pngSize } from "../scripts/lib/site-icons.mjs";
import { addPublicDetails } from "../scripts/lib/icons.mjs";
import { fetchAdminPublishedConnectors } from "../scripts/lib/learn-connectors.mjs";
import { IDENTITY_ENV, identityReply, png, reply, withEnv, withFetch } from "./support/network.mjs";
import { plugin } from "./helpers.mjs";

const tempDir = () => mkdtempSync(join(tmpdir(), "almanac-test-"));

// ---------------------------------------------------------------- managed identity

test("the managed identity is only used when the platform provides it", async () => {
  await withEnv({ IDENTITY_ENDPOINT: "", IDENTITY_HEADER: "" }, async () => {
    assert.equal(managedIdentityAvailable(), false);
    await assert.rejects(() => getManagedIdentityToken("https://graph.microsoft.com"), /No managed identity/);
  });
});

test("a token is requested with the identity header and the expiry is read as milliseconds", async () => {
  await withEnv(IDENTITY_ENV, () =>
    withFetch(identityReply, async (calls) => {
      const { token, expiresOn } = await getManagedIdentityToken("https://graph.microsoft.com");
      assert.equal(token, "tok-123");
      assert.ok(expiresOn > Date.now());
      assert.match(calls[0].url, /resource=https%3A%2F%2Fgraph\.microsoft\.com/);
      assert.equal(calls[0].init.headers["X-IDENTITY-HEADER"], "secret-header");
    }),
  );
});

test("a refused token request is an error that names the status", async () => {
  await withEnv(IDENTITY_ENV, () =>
    withFetch(
      (url) => reply(url, "no", { status: 401 }),
      () => assert.rejects(() => getManagedIdentityToken("x"), /401/),
    ),
  );
});

// ---------------------------------------------------------------- email through Communication Services

const acs = (calls, status = 202) => (url, init) => {
  if (url.startsWith("http://identity.test")) return identityReply(url);
  if (url.includes("/emails:send")) return reply(url, status === 202 ? "" : "denied", { status });
  return undefined;
};

test("the digest is posted to Communication Services with a bearer token and one recipient entry per address", async () => {
  await withEnv(IDENTITY_ENV, () =>
    withFetch(acs(), async (calls) => {
      await sendDigest({ endpoint: "https://acs.example.com/", sender: "from@x.com", recipients: ["a@x.com", "b@x.com"], subject: "S", html: "<p>h</p>", text: "t" });
      const send = calls.find((c) => c.url.includes("/emails:send"));
      assert.equal(send.url, "https://acs.example.com/emails:send?api-version=2023-03-31");
      assert.equal(send.init.headers.Authorization, "Bearer tok-123");
      const body = JSON.parse(send.init.body);
      assert.equal(body.senderAddress, "from@x.com");
      assert.deepEqual(body.recipients.to, [{ address: "a@x.com" }, { address: "b@x.com" }]);
      assert.deepEqual(body.content, { subject: "S", plainText: "t", html: "<p>h</p>" });
    }),
  );
});

test("anything other than 202 from Communication Services is reported with the response text", async () => {
  await withEnv(IDENTITY_ENV, () =>
    withFetch(acs(null, 403), () =>
      assert.rejects(() => sendDigest({ endpoint: "https://acs.example.com", sender: "f", recipients: ["a@x.com"], subject: "s", html: "h", text: "t" }), /403 denied/),
    ),
  );
});

// ---------------------------------------------------------------- Log Analytics

const table = (columns, rows) => ({ tables: [{ columns: columns.map((name) => ({ name })), rows }] });

test("workspace rows come back as objects keyed by column name", async () => {
  await withEnv(IDENTITY_ENV, () =>
    withFetch(
      (url) => identityReply(url) ?? (url.includes("api.loganalytics.io/v1/workspaces/ws-1/query") ? reply(url, table(["slug", "n"], [["a", 3], ["b", 1]])) : undefined),
      async (calls) => {
        assert.deepEqual(await queryWorkspace("ws-1", "AppEvents | take 1"), [{ slug: "a", n: 3 }, { slug: "b", n: 1 }]);
        const call = calls.find((c) => c.url.startsWith("https://api.loganalytics.io"));
        assert.equal(call.init.headers.Authorization, "Bearer tok-123");
        assert.equal(JSON.parse(call.init.body).query, "AppEvents | take 1");
      },
    ),
  );
});

test("an empty result and a failed query are handled", async () => {
  await withEnv(IDENTITY_ENV, async () => {
    await withFetch((url) => identityReply(url) ?? reply(url, { tables: [] }), async () => assert.deepEqual(await queryWorkspace("w", "q"), []));
    await withFetch((url) => identityReply(url) ?? reply(url, "bad query", { status: 400 }), () => assert.rejects(() => queryWorkspace("w", "q"), /400 bad query/));
  });
});

test("the weekly report runs every query and returns them together with the totals unwrapped", async () => {
  await withEnv(IDENTITY_ENV, () =>
    withFetch(
      (url, init) => {
        if (identityReply(url)) return identityReply(url);
        const q = JSON.parse(init.body).query;
        return reply(url, q.includes("summarize visits") ? table(["visits"], [[7]]) : table(["x"], []));
      },
      async (calls) => {
        const report = await runReport("ws", 7);
        assert.equal(report.totals.visits, 7);
        assert.equal(report.days, 7);
        for (const key of ["plugins", "searches", "noResults", "referrers", "entry", "removed"]) assert.ok(Array.isArray(report[key]), key);
        assert.equal(calls.filter((c) => c.url.startsWith("https://api.loganalytics.io")).length, 8);
      },
    ),
  );
});

// ---------------------------------------------------------------- skill files

test("a skill's published files are listed from the CDN index, keeping only safe paths and sizes", async () => {
  const base = "https://res.cdn.office.net/s/abc/1.0";
  const plugins = [
    plugin("A", "A", {
      skills: [
        { name: "good", sourceUrl: `${base}/good` },
        { name: "none", sourceUrl: `${base}/none` },
        { name: "broken", sourceUrl: `${base}/broken` },
        { name: "nosource" },
      ],
    }),
  ];
  const index = {
    files: [
      { path: "files/SKILL.md", size: 100 },
      { path: "files/refs/a.md", size: 5 },
      { path: "../etc/passwd", size: 1 },
      { path: "files/../x", size: 1 },
      { path: "files/huge.bin", size: 50 * 1024 * 1024 },
      { path: "other/SKILL.md", size: 1 },
    ],
  };
  await withFetch(
    (url) => {
      if (url === `${base}/good/index.json`) return reply(url, index);
      if (url === `${base}/none/index.json`) return reply(url, "", { status: 404 });
      if (url === `${base}/broken/index.json`) throw new Error("socket hang up");
      return undefined;
    },
    async () => {
      const stats = await addSkillSources(plugins);
      const [good, none, broken, nosource] = plugins[0].skills;
      assert.deepEqual(good.files, [{ path: "files/SKILL.md", size: 100 }, { path: "files/refs/a.md", size: 5 }]);
      assert.equal(none.sourceUrl, undefined, "a skill with no readable folder is listed without published files");
      assert.equal(broken.sourceUrl, undefined);
      assert.equal(nosource.files, undefined);
      assert.deepEqual(stats, { total: 4, withFiles: 1, files: 2 });
    },
  );
});

test("an index without SKILL.md is not trusted", async () => {
  const plugins = [plugin("A", "A", { skills: [{ name: "s", sourceUrl: "https://res.cdn.office.net/s/x" }] })];
  await withFetch((url) => reply(url, { files: [{ path: "files/readme.md", size: 1 }] }), async () => {
    await addSkillSources(plugins);
    assert.equal(plugins[0].skills[0].sourceUrl, undefined);
  });
});

// ---------------------------------------------------------------- website icons

const page = (links) => `<html><head>${links}</head><body></body></html>`;

test("a plugin with no logo gets its publisher's website icon, and each website is asked once", async () => {
  const dir = tempDir();
  mkdirSync(join(dir, "icons"), { recursive: true });
  try {
    const plugins = [
      plugin("P_1", "One", { connectors: [{ mcpServerUrl: "https://mcp.brand.com/a" }] }),
      plugin("P_2", "Two", { connectors: [{ mcpServerUrl: "https://mcp.brand.com/b" }] }),
      plugin("P_3", "Hosted", { connectors: [{ mcpServerUrl: "https://app.azurewebsites.net/m" }] }),
      plugin("P_4", "Has logo", { iconUrl: "/data/icons/P_4.png", connectors: [{ mcpServerUrl: "https://mcp.other.com/m" }] }),
      plugin("learn-x", "Learn", { source: "learn", connectors: [{ mcpServerUrl: "https://mcp.learn.com/m" }] }),
    ];
    await withFetch(
      (url) => {
        if (url === "https://brand.com/") return reply(url, page('<link rel="apple-touch-icon" href="/touch.png">'), { headers: { "Content-Type": "text/html" } });
        if (url === "https://brand.com/touch.png") return reply(url, png(180, 180));
        return undefined;
      },
      async (calls) => {
        const result = await addSiteIcons(plugins, dir);
        assert.deepEqual(result, { found: 2, tried: 3 });
        assert.equal(plugins[0].iconUrl, "/data/icons/P_1.png");
        assert.equal(plugins[1].iconUrl, "/data/icons/P_2.png");
        assert.equal(plugins[2].iconUrl, undefined);
        assert.equal(plugins[3].iconUrl, "/data/icons/P_4.png");
        assert.deepEqual(readdirSync(join(dir, "icons")).sort(), ["P_1.png", "P_2.png"]);
        assert.equal(calls.filter((c) => c.url === "https://brand.com/").length, 1);
        assert.ok(!calls.some((c) => c.url.includes("learn.com") || c.url.includes("other.com") || c.url.includes("azurewebsites")));
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a tiny, non-square or non-PNG icon is rejected and the next candidate is tried", async () => {
  const dir = tempDir();
  mkdirSync(join(dir, "icons"), { recursive: true });
  try {
    const plugins = [plugin("P_1", "One", { connectors: [{ mcpServerUrl: "https://brand.io/m" }] })];
    await withFetch(
      (url) => {
        if (url === "https://brand.io/") return reply(url, page('<link rel="apple-touch-icon" href="/tiny.png"><link rel="icon" href="/wide.png" sizes="192x192"><link rel="icon" href="/tall.png" sizes="200x200"><link rel="icon" href="/fake.png" sizes="128x128"><link rel="icon" href="/good.png" sizes="64x64">'));
        if (url === "https://brand.io/tiny.png") return reply(url, png(16, 16));
        if (url === "https://brand.io/wide.png") return reply(url, png(400, 100));
        if (url === "https://brand.io/tall.png") return reply(url, png(100, 400));
        if (url === "https://brand.io/fake.png") return reply(url, "<html>not an image</html>");
        if (url === "https://brand.io/good.png") return reply(url, png(64, 64));
        return undefined;
      },
      async () => {
        assert.deepEqual(await addSiteIcons(plugins, dir), { found: 1, tried: 1 });
        assert.equal(plugins[0].iconUrl, "/data/icons/P_1.png");
        const saved = new Uint8Array(readFileSync(join(dir, "icons", "P_1.png")));
        assert.deepEqual(pngSize(saved), { width: 64, height: 64 }, "the 64px square icon was kept, not the tiny, wide, tall or fake ones");
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a website that cannot be reached, or redirects off https, leaves the plugin without an icon", async () => {
  const dir = tempDir();
  mkdirSync(join(dir, "icons"), { recursive: true });
  try {
    const plugins = [plugin("P_1", "Down", { connectors: [{ mcpServerUrl: "https://down.example.org/m" }] }), plugin("P_2", "Insecure", { connectors: [{ mcpServerUrl: "https://plain.example.net/m" }] })];
    await withFetch(
      (url) => {
        if (url.includes("down.example.org")) throw new Error("ECONNREFUSED");
        if (url.includes("plain.example.net")) return reply(url.replace("https", "http"), png(64, 64));
        return undefined;
      },
      async () => {
        assert.deepEqual(await addSiteIcons(plugins, dir), { found: 0, tried: 2 });
        assert.deepEqual(readdirSync(join(dir, "icons")), []);
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- public Catalog logos

const EXPLORE = "https://www.microsoft.com/en-us/copilot/features/plugins/";
const CDN = "https://res.cdn.office.net/taos-platsvcs-controlplane/public-metadata/public-catalog.json";

function catalogSite({ snapshot, cdn, icons = {} } = {}) {
  return (url) => {
    if (url === `${EXPLORE}explore`) return reply(url, '<script src="/en-us/copilot/features/plugins/static/index-abc.js"></script>');
    if (url === "https://www.microsoft.com/en-us/copilot/features/plugins/static/index-abc.js") return reply(url, '..."data/public-titles.json":"data/public-titles.123abc.json"...');
    if (url === `${EXPLORE}data/public-titles.123abc.json`) return snapshot ? reply(url, snapshot) : reply(url, "gone", { status: 404 });
    if (url === CDN) return cdn ? reply(url, cdn) : reply(url, "gone", { status: 404 });
    if (icons[url]) return reply(url, icons[url]);
    return undefined;
  };
}

const title = (id, name, extra = {}) => ({ titleId: id, name, publisher: "Pub", iconUrl: `https://icons.example/${id}.png`, privacyUrl: `https://p.example/${id}`, termsOfUseUrl: `https://t.example/${id}`, ...extra });

test("logos and publisher links come from both copies of the public Catalog, the snapshot winning", async () => {
  const dir = tempDir();
  try {
    const plugins = [plugin("A", "Alpha"), plugin("B", "Beta"), plugin("C", "Gamma")];
    await withFetch(
      catalogSite({
        snapshot: [title("A", "Alpha", { iconUrl: "https://icons.example/A-snapshot.png" })],
        cdn: { titles: [title("A", "Alpha"), title("B", "Beta")] },
        icons: { "https://icons.example/A-snapshot.png": png(64, 64), "https://icons.example/B.png": png(64, 64) },
      }),
      async () => {
        const result = await addPublicDetails(plugins, dir);
        assert.equal(result.saved, 2);
        assert.equal(result.withoutLogo, 1);
        assert.equal(plugins[0].iconUrl, "/data/icons/A.png");
        assert.equal(plugins[0].privacyUrl, "https://p.example/A");
        assert.equal(plugins[0].termsUrl, "https://t.example/A");
        assert.equal(plugins[1].iconUrl, "/data/icons/B.png");
        assert.equal(plugins[2].iconUrl, undefined);
        assert.deepEqual(readdirSync(join(dir, "icons")).sort(), ["A.png", "B.png"]);
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("one copy of the Catalog being down is tolerated, and both being down is an error", async () => {
  const dir = tempDir();
  try {
    const plugins = [plugin("B", "Beta")];
    await withFetch(catalogSite({ cdn: [title("B", "Beta")], icons: { "https://icons.example/B.png": png(64, 64) } }), async () => {
      assert.equal((await addPublicDetails(plugins, dir)).saved, 1);
    });
    await withFetch(catalogSite({}), () => assert.rejects(() => addPublicDetails([plugin("B", "Beta")], dir), /Neither copy/));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a logo that is not a PNG is reported and the plugin keeps the site icon; non-https links are dropped", async () => {
  const dir = tempDir();
  try {
    const plugins = [plugin("A", "Alpha")];
    await withFetch(
      catalogSite({ snapshot: [title("A", "Alpha", { privacyUrl: "http://insecure.example" })], icons: { "https://icons.example/A.png": "<svg/>" } }),
      async () => {
        const result = await addPublicDetails(plugins, dir);
        assert.equal(result.saved, 0);
        assert.match(result.failures[0], /Alpha: not a PNG/);
        assert.equal(plugins[0].iconUrl, undefined);
        assert.equal(plugins[0].privacyUrl, undefined);
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a Learn entry borrows the Microsoft-published Catalog entry with its name or 'MCP Server' added", async () => {
  const dir = tempDir();
  try {
    const plugins = [plugin("learn-salesforce", "Salesforce", { source: "learn" }), plugin("learn-other", "Other", { source: "learn" })];
    await withFetch(
      catalogSite({ snapshot: [title("T_sf", "Salesforce MCP Server", { publisher: "Microsoft Corporation" }), title("T_o", "Other", { publisher: "Someone Else" })], icons: { "https://icons.example/T_sf.png": png(64, 64) } }),
      async () => {
        await addPublicDetails(plugins, dir);
        assert.equal(plugins[0].iconUrl, "/data/icons/learn-salesforce.png");
        assert.equal(plugins[1].iconUrl, undefined, "only Microsoft's own titles are matched by name");
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------- Microsoft Learn

const LEARN = "https://learn.microsoft.com/en-us/microsoft-365/copilot/connectors";
const OVERVIEW = `${LEARN}/admin-published-federated-connectors`;

const overviewHtml = (rows, updated = "12/01/2026") => `<html><head><meta name="updated_at" content="${updated}"></head><body>
<h2 id="connectors-available-through-this-path">Connectors</h2>
<table><tr><th>Name</th><th>Endpoint</th><th>Auth</th></tr>${rows}</table></body></html>`;

const row = (name, endpoint, auth, href) => `<tr><td>${href ? `<a href="${href}">${name}</a>` : name}</td><td><code>${endpoint}</code></td><td>${auth}</td></tr>`;

const connectorPage = `<html><head><meta name="updated_at" content="12/10/2026"></head><body>
<h2 id="overview">Overview</h2><p>Gives Microsoft 365 Copilot live access to Acme &amp; friends.</p><p>Second paragraph.</p>
<h2 id="next">Next</h2><p>ignored</p>
<table><tr><th>Skill</th><th>Description</th></tr><tr><td>find-things</td><td>Finds things &lt;fast&gt;</td></tr></table></body></html>`;

test("the Learn overview becomes catalog entries with endpoint, auth, skills and the product's current name", async () => {
  await withFetch(
    (url) => {
      if (url === OVERVIEW) return reply(url, overviewHtml(row("Acme (preview)", "https://api.acme.com/mcp", "OAuth 2.0", "acme.md") + row("Tenant Co", "https://{tenant}.tenantco.com/mcp", "API key")));
      if (url === `${LEARN}/acme.md`) return reply(url, connectorPage);
      return undefined;
    },
    async () => {
      const [acme, tenant] = await fetchAdminPublishedConnectors();
      assert.equal(acme.id, "learn-acme");
      assert.equal(acme.name, "Acme", "the (preview) marker is dropped");
      assert.equal(acme.publisherType, "fcc");
      assert.equal(acme.source, "learn");
      assert.equal(acme.shortDescription, "Gives Microsoft Copilot live access to Acme & friends.");
      assert.match(acme.description, /Second paragraph\./);
      assert.equal(acme.updated, "12/10/2026");
      assert.equal(acme.docsUrl, `${LEARN}/acme.md`);
      assert.deepEqual(acme.connectors[0], {
        id: "acme-mcp",
        displayName: "Acme",
        description: "Acme's MCP server, published to Microsoft Copilot as an admin-published connector.",
        mcpServerUrl: "https://api.acme.com/mcp",
        authType: "OAuth 2.0",
      });
      assert.deepEqual(acme.skills, [{ folder: "skills/find-things", name: "find-things", description: "Finds things <fast>" }]);
      assert.equal(tenant.connectors[0].mcpServerUrl, null);
      assert.equal(tenant.connectors[0].mcpUrlPattern, "https://{tenant}.tenantco.com/mcp");
      assert.match(tenant.description, /administrator publishes the connector/);
    },
  );
});

test("a connector page that cannot be read is skipped, not fatal", async () => {
  const warnings = [];
  const realWarn = console.warn;
  console.warn = (m) => warnings.push(m);
  try {
    await withFetch(
      (url) => (url === OVERVIEW ? reply(url, overviewHtml(row("Acme", "https://api.acme.com/mcp", "OAuth", "gone.md"))) : reply(url, "", { status: 404 })),
      async () => {
        const [acme] = await fetchAdminPublishedConnectors();
        assert.deepEqual(acme.skills, []);
        assert.match(acme.shortDescription, /Connects Microsoft Copilot to Acme/);
        assert.match(warnings.join(), /Acme: its Learn page was skipped/);
      },
    );
  } finally {
    console.warn = realWarn;
  }
});

test("a changed page layout fails loudly instead of returning wrong data", async () => {
  await withFetch((url) => reply(url, "<html><body><h1>Redesigned</h1></body></html>"), () => assert.rejects(() => fetchAdminPublishedConnectors(), /connector table was not found/));
  await withFetch((url) => reply(url, overviewHtml("")), () => assert.rejects(() => fetchAdminPublishedConnectors(), /lists no connectors/));
  await withFetch((url) => reply(url, "", { status: 503 }), () => assert.rejects(() => fetchAdminPublishedConnectors(), /HTTP 503/));
});
