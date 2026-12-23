# Copilot Plugin Almanac for WIQD

Search the [Copilot Plugin Almanac](https://pluginalmanac.com) from the Work IQ Dev Tools (`wiqd`) CLI, and turn any catalog entry into a normal WIQD plugin project.

The Almanac is a public catalog of Microsoft Copilot plugins. This extension reads its public data files, so **no sign-in is required** and nothing is sent to the Almanac except ordinary `GET` requests.

```text
wiqd almanac search <text>        Find plugins
wiqd almanac show <slug-or-name>  See a plugin's connectors, skills and version history
wiqd almanac changes              See what was added, updated or removed recently
wiqd almanac scaffold <slug>      Start a WIQD plugin project from a catalog entry
```

## Requirements

- `wiqd` 1.4.0 or later
- Node.js 24 or later (already required by `wiqd`)
- Network access to `pluginalmanac.com`
- For `scaffold`: `wiqd` on your `PATH` (or `ALMANAC_WIQD_PATH`, see [Settings](#settings))

## Install

> **Not published to npm yet.** Until it is, use [Install from this repository](#install-from-this-repository) below. The npm steps in this section describe what installing will look like once the package is published.

`wiqd` discovers extensions in its own `node_modules` folder, so install the package there and then activate it:

```powershell
# Windows (PowerShell)
cd (Join-Path (npm root -g) '@microsoft/wiqd')
npm install @troystaylor/wiqd-almanac
wiqd ext add troystaylor.almanac
```

```bash
# macOS / Linux
cd "$(npm root -g)/@microsoft/wiqd"
npm install @troystaylor/wiqd-almanac
wiqd ext add troystaylor.almanac
```

### Install from this repository

Copy this folder into `wiqd`'s `node_modules`, then activate it:

```powershell
# Windows (PowerShell), from the root of a clone of troystaylor/Copilot-Plugin-Almanac
$wiqd = Join-Path (npm root -g) '@microsoft/wiqd'
New-Item -ItemType Directory -Force "$wiqd\node_modules\@troystaylor" | Out-Null
Copy-Item .\wiqd-extension "$wiqd\node_modules\@troystaylor\wiqd-almanac" -Recurse
wiqd ext add troystaylor.almanac
```

To remove it: `wiqd ext remove troystaylor.almanac`.

Check that it loaded:

```text
wiqd ext list
wiqd doctor
```

`wiqd ext list` shows `troystaylor.almanac` as `active`. `wiqd doctor` includes a **Copilot Plugin Almanac** check that confirms the site answers.

To turn it off, run `wiqd ext remove troystaylor.almanac`. To delete it, run `npm uninstall @troystaylor/wiqd-almanac` in the same folder you installed it from.

## Search

```text
wiqd almanac search <text> [--type microsoft|partner|fcc] [--category <name>]
                           [--sort relevance|updated|name|popular|added|skills]
                           [--top <n>] [--include-removed]
```

`<text>` can be several words. A plugin has to match every word somewhere in its name, publisher, categories, connectors, skills or description. Matches in the name rank highest, then publisher, category and connector matches, then descriptions.

| Option | What it does |
|--------|--------------|
| `--type` | Only plugins from Microsoft (`microsoft`), partners (`partner`) or FCC (`fcc`) |
| `--category` | Only plugins in this category, such as `"Sales and marketing"`. Not case-sensitive. An unknown category lists the valid ones |
| `--sort` | `relevance` (default), `updated` (newest first), `name`, `popular`, `added` (newest first) or `skills` (most skills first). `popular` puts the plugins ranked in the Almanac's recent popularity list first |
| `--top` | How many rows to show (default 10, maximum 500) |
| `--include-removed` | Also search plugins that have left the catalog. They are marked `(removed)` |

```text
> wiqd almanac search mail --top 3

Almanac search: "mail"
83 matching plugins · showing 3 · sorted by relevance
  Name         Publisher               Type      Version   Updated      Skills   MCP   Slug
  ──────────   ─────────────────────   ───────   ───────   ──────────   ──────   ───   ──────────
  Mailrith     Mailrith                partner   1.1.2     2026-12-01   0        1     mailrith
  MailerLite   Microsoft Corporation   partner   1.1.0     2026-12-01   0        1     mailerlite
  Multi Mail   Lumman Ltd              partner   1.2.1     2026-12-23   0        1     multi-mail
```

`MCP` counts the connectors that have a fixed MCP server URL.

More examples:

```text
wiqd almanac search crm --type microsoft --sort skills
wiqd almanac search "sales pipeline" --category CRM --top 20
wiqd almanac search legacy --include-removed
```

## Show

```text
wiqd almanac show <slug-or-name>
```

Shows the publisher, version, version history, categories, every connector with its MCP server URL and authentication type, every skill with its description, and the links to the plugin's Almanac page, documentation, privacy statement and terms.

`<slug-or-name>` is the slug from `search` (for example `gmail`), the plugin's exact name, or a unique beginning of either. If it matches several plugins, the command lists them and asks you to be more specific.

```text
wiqd almanac show gmail
wiqd almanac show "A365 Analytics (Frontier)"
```

## Changes

```text
wiqd almanac changes [--days <n>] [--all]
```

Lists plugins that were added, updated or removed in the last `<n>` days (default 7, counting today). The newest changes come first.

The Almanac records many quiet **republished** updates, where a publisher resubmitted a plugin without changing its version, skills or server. These are hidden by default and counted in the summary line. Add `--all` to show them.

```text
wiqd almanac changes --days 3
wiqd almanac changes --days 30 --all
```

## Scaffold

```text
wiqd almanac scaffold <slug-or-name> [--out <dir>] [--dry-run]
```

Creates a regular WIQD plugin project for an Almanac plugin by running the `wiqd` commands you would run yourself:

1. `wiqd plugin create` makes the project folder, named after the plugin's slug, inside `--out` (default: the current directory).
2. `wiqd plugin add connector` runs once for every connector that has a fixed MCP server URL.
3. `wiqd plugin add skill` runs once for each of the plugin's skills, up to 20.

The result is an ordinary WIQD project. Continue with `wiqd plugin validate --mode source`, `wiqd plugin provision` and the rest of the usual workflow.

What you should know:

- **Existing folders are never overwritten.** If `<out>/<slug>` exists, the command stops before changing anything.
- **Connectors without a fixed MCP URL are skipped**, such as connectors that use a per-tenant address. They are listed in the output with the URL pattern, so you can add them yourself with `wiqd plugin add connector`.
- **Skills beyond the first 20 are skipped**, and skills that repeat a name are ignored. The skipped skills are listed.
- **Skills get their Almanac description.** The generated `SKILL.md` keeps the standard WIQD template but its `description` is filled in. Write the instructions yourself; the Almanac does not publish skill text through this extension.
- **Authentication is not configured.** Each connector is added with no authentication settings. The Almanac page and the connector's documentation describe what the service needs.
- **Developer details and names are template values.** Edit `appPackage/manifest.json` before you provision or publish.
- Each `wiqd` call takes several seconds, so a plugin with many skills takes a few minutes. Progress is printed as it goes.
- `--dry-run` prints the plan and runs no `wiqd` commands.

```text
> wiqd almanac scaffold a365-analytics-frontier --out C:\work

Scaffolded A365 Analytics (Frontier)

  Project        C:\work\a365-analytics-frontier
  Plugin         A365 Analytics (Frontier) (Microsoft Corporation)
  Connectors     1 added
                 + A365 Analytics (Frontier)  https://api.analysis.insights.svc.cloud.microsoft/mcp
  Skills         7 added
                 + a365-analytics
                 ...
  Almanac page   https://pluginalmanac.com/plugins/a365-analytics-frontier/
```

If some connectors or skills can't be added, the project is still created. The command reports what failed and exits with code 1.

## JSON output and exit codes

Add `--json` to any command for the standard `wiqd` envelope:

```json
{
  "schemaVersion": "2.1",
  "status": "success",
  "command": "almanac.search",
  "correlationId": "…",
  "data": { "query": "mail", "total": 83, "shown": 3, "plugins": [ … ] }
}
```

Failures use `"status": "error"` with `error.code`, `error.message` and, where it helps, `error.remediation`.

| Exit code | Meaning |
|-----------|---------|
| `0` | Success |
| `1` | Bad input (unknown plugin, invalid option), the Almanac could not be reached or answered with an error, or `scaffold` could not finish |
| `2` | Configuration problem: invalid `ALMANAC_BASE_URL` or `ALMANAC_TIMEOUT_MS`, or `wiqd` could not be found for `scaffold` |

## Settings

| Environment variable | Default | Purpose |
|----------------------|---------|---------|
| `ALMANAC_BASE_URL` | `https://pluginalmanac.com` | Where to read the Almanac data from |
| `ALMANAC_TIMEOUT_MS` | `15000` | How long to wait for each request. A timeout or dropped connection is retried up to twice |
| `ALMANAC_WIQD_PATH` | `wiqd` from `PATH` | Launcher `scaffold` uses for the `wiqd` commands (`wiqd.cmd`, `wiqd.exe` or `wiqd.js`) |

The data comes from `/data/catalog.json`, `/archive/changes.json` and `/archive/popularity.json`. `wiqd almanac <command> --mock` returns built-in sample data without any network access.

## Troubleshooting

| Symptom | What to do |
|---------|------------|
| `Could not reach pluginalmanac.com` | Check your network connection and any proxy or firewall. If you use a proxy, start Node with `NODE_USE_ENV_PROXY=1` so it honors `HTTPS_PROXY`. Run `wiqd doctor` to re-test |
| `Timed out after 15s` | Your connection is slow. Set `ALMANAC_TIMEOUT_MS` to a larger value, for example `45000` |
| `Could not find the wiqd CLI` (exit 2) | Put `wiqd` on your `PATH`, or set `ALMANAC_WIQD_PATH` to its launcher |
| `Refusing to overwrite an existing folder` | Pick another `--out`, or rename or delete the folder |
| `"…" matches 2 plugins` | Use the exact slug shown in the list |
| `No plugin uses the category` | The message lists the valid categories |
| `Unknown command 'almanac'` | The extension isn't active. Run `wiqd ext add troystaylor.almanac`; if that says it isn't installed, install the package as shown in [Install](#install) |

## License

MIT. © Troy Taylor.
