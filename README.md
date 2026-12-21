# Copilot Plugin Almanac

A browsable reference of Microsoft Copilot plugins, MCP servers and skills, at **[pluginalmanac.com](https://pluginalmanac.com)**.

Search the catalog by task, plugin, skill or publisher. Each plugin page is laid out like a repository: a file browser with a rendered README, per-file Raw, Copy and Download, and a **Download .zip** of a ready-to-edit [WIQD](https://aka.ms/wiqd/docs) project.

This is an unofficial community project. It is not affiliated with or endorsed by Microsoft.

## What's in it

| | |
| --- | --- |
| Plugins | Microsoft, admin-published and partner plugins that have skills or connectors |
| MCP servers | The server URL and authentication type for each connector, which the official catalog doesn't publish |
| Skills | Names, descriptions and the publisher's own skill files, each with a link back to its source |
| Projects | A WIQD project for any plugin, generated in your browser |

The catalog is refreshed nightly. The footer shows when the data was last generated.

## Content and takedown

Skill files, logos and descriptions belong to their publishers. They are shown with links back to the source and to the publisher's terms and privacy policy. If you publish a plugin and want something changed or removed, [open an issue](../../issues/new) or email [troy@troystaylor.com](mailto:troy@troystaylor.com) and I'll review it.

The site sets no cookies. It counts visits anonymously (page views, searches, downloads and outbound links, with no persistent ID and nothing sent when Do Not Track or Global Privacy Control is on) to show which plugins are popular. See the [privacy page](https://pluginalmanac.com/privacy/).

## How it works

```
Azure Container Apps job (cron, 11:00 UTC)
   │  sync from the Microsoft Graph package catalog, sanity checks
   ▼
commit to public/data  ──▶  GitHub Actions builds the site  ──▶  GitHub Pages (pluginalmanac.com)
```

- `src/` is a Vite, React and Fluent UI app that reads `public/data/catalog.json` and the logos in `public/data/icons/`.
- `scripts/prerender.mjs` runs after the Vite build. It merges `public/curated/` into the catalog, gives each plugin a URL slug, and writes a static page for each plugin at `/plugins/<slug>/` with its own title, description and canonical URL, plus `sitemap.xml` and `404.html`, so search engines can index every plugin.
- `scripts/sync-graph.mjs` pulls the catalog from Microsoft Graph, `scripts/lib/icons.mjs` adds logos and publisher links from the public Copilot Plugin Catalog, and `scripts/lib/learn-connectors.mjs` adds the admin-published connectors (Salesforce, ServiceNow, Benchling and Snowflake) that Microsoft documents on Microsoft Learn. Graph only lists those when the tenant has published them.
- `scripts/refresh.mjs` runs the sync, checks the result and commits only the files that changed.
- `scripts/deploy-schedule.ps1` builds the sync job's image and creates or updates the Azure job.

The sync needs read access to a Microsoft 365 tenant's Copilot package catalog, so it runs in the maintainer's own Azure subscription and is not something you need to run to use or contribute to the site.

## Run it locally

```powershell
npm ci
npm run dev
```

The committed `public/data` folder is real catalog data, so the site works as soon as it starts.

## License

[MIT](./LICENSE) for the code. The catalog data and publisher content are not covered by this license.
