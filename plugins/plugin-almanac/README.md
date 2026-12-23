# Plugin Almanac for GitHub Copilot CLI and Claude Code

Two skills that let your coding assistant use the [Copilot Plugin Almanac](https://pluginalmanac.com), an unofficial reference of Microsoft Copilot plugins, MCP servers and skills.

| Skill | What it does |
| --- | --- |
| `find-copilot-plugins` | Answers "is there already a plugin for X?", compares plugins, and reports what is new, updated, removed or popular. |
| `build-on-an-existing-plugin` | Checks the Almanac before you build a plugin, then starts your project from a match using [Work IQ Dev Tools (WIQD)](https://microsoft.github.io/wiqd/). |

## Install

GitHub Copilot CLI:

```
copilot plugin marketplace add troystaylor/Copilot-Plugin-Almanac
copilot plugin install plugin-almanac@plugin-almanac
```

Claude Code:

```
claude plugin marketplace add troystaylor/Copilot-Plugin-Almanac
claude plugin install plugin-almanac@plugin-almanac
```

Start a new session after installing. Then ask, for example, "Is there already a Copilot plugin for Salesforce?" or "Build a plugin like the DocuSign one".

## Ways the skills reach the data

The skills use the first of these that is available: the Almanac MCP server (`https://func-almanac-subs.azurewebsites.net/api/mcp`), the `wiqd almanac` commands from the WIQD extension, or the public JSON files at `https://pluginalmanac.com/data/catalog.json`. Nothing here needs you to sign in.

## About the data

The Almanac is unofficial and is not affiliated with or endorsed by Microsoft. It is synced nightly, so it can lag the live catalog by a day. Plugin pages: `https://pluginalmanac.com/plugins/<slug>/`.

MIT license. Questions or problems: troy@troystaylor.com.
