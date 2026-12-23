---
name: find-copilot-plugins
description: Find existing Microsoft Copilot plugins, MCP servers and skills in the unofficial Copilot Plugin Almanac. Use when the user asks whether a plugin, connector, MCP server or skill already exists for a task or product, what a Copilot plugin contains, which plugins are new, updated, removed or popular, or wants to compare plugins before building one.
---

# Find Copilot plugins in the Almanac

The [Copilot Plugin Almanac](https://pluginalmanac.com) is an unofficial, public reference of the Microsoft Copilot plugin catalog: plugins, the MCP servers (connectors) and skills inside them, versions, a changelog, removed plugins, and popularity. It is synced nightly. It is not affiliated with or endorsed by Microsoft.

## Pick the best way to query it

Use the first of these that is available. Do not ask the user to install anything just to answer a lookup question.

1. **The Almanac MCP server**, if its tools (`search_plugins`, `get_plugin`, `get_skill_file`, `list_changes`, `list_categories`, `popular_plugins`) are connected. The endpoint is `https://mcp.pluginalmanac.com/api/mcp` (public, read-only, no sign-in).
2. **The `wiqd almanac` commands**, if the WIQD extension is installed: `wiqd almanac search <text>`, `wiqd almanac show <slug>`, `wiqd almanac changes`. Add `--json` when you need to read the result.
3. **The public data files**, which need nothing installed:
   - `https://pluginalmanac.com/data/catalog.json` has every plugin (`plugins`) and every removed plugin (`removed`), roughly 3 MB. Download it once and filter it locally with a script instead of reading it into the conversation.
   - `https://pluginalmanac.com/archive/changes.json` has the daily change log, `https://pluginalmanac.com/archive/popularity.json` has the popularity order.

## How to search

A plugin matches when every word in the request appears in its name, publisher, short description, categories (`tags`), or any skill name or description. Try synonyms before concluding nothing exists, because plugin names are brand names and the useful words are often in the description or skill text.

Each plugin has: `name`, `slug`, `publisher`, `publisherType` (`microsoft`, `partner`, or `fcc` for admin-published connectors), `shortDescription`, `tags`, `connectors` (MCP servers, with `mcpServerUrl` and `authType`), `skills` (name and description), `version`, `updated`, and sometimes `versionHistory`, `docsUrl`, `privacyUrl` and `termsUrl`.

## What to tell the user

- Give the plugin's name, publisher, what it does in a sentence, and its page: `https://pluginalmanac.com/plugins/<slug>/`.
- Say how many MCP servers and skills it has, and the connector's sign-in type when relevant.
- If the user is choosing between plugins, compare them on what they cover, who publishes them, and how recently they were updated.
- A plugin under `removed` is no longer in the catalog. Say so, and give the dates (`removed.lastSeen`, `removed.on`). A plugin of type `fcc` that shows as removed may still be available to admins in the Microsoft 365 admin center.
- State the age of the data (`generatedAt` in the catalog) when freshness matters, and that the Almanac is unofficial. For anything that matters (licensing, tenant availability, security review), point to the publisher's own documentation.

## Do not

- Do not present Almanac data as Microsoft's official statement.
- Do not copy a publisher's skill instructions into a new plugin without checking the licence. Skill files belong to their publishers, except the community-written Salesforce skills, which are MIT licensed and marked as such.
