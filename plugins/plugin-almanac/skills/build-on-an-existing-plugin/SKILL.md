---
name: build-on-an-existing-plugin
description: Check the Copilot Plugin Almanac for an existing plugin before building a new Microsoft Copilot plugin, then start the new project from it with Work IQ Dev Tools (WIQD). Use when the user wants to create, scaffold, clone, extend or reimplement a Copilot plugin, connector or skill, or says things like "build a plugin like X" or "start from an existing plugin".
---

# Build on an existing plugin

Before creating a plugin from nothing, look for one that already does most of the job. This takes a minute and often saves the whole build.

## 1. Look first

Use the `find-copilot-plugins` skill to search the Almanac for the capability the user describes. Show the best two or three matches with their pages (`https://pluginalmanac.com/plugins/<slug>/`) and ask whether one of them is enough, a good starting point, or not what they want. Stop here if an existing plugin already does the job: tell the user how to add it from the catalog instead of building a copy.

## 2. Start from the match

If the user wants a starting point:

- **With the WIQD extension installed**, run `wiqd almanac scaffold <slug>`. It creates a normal WIQD project and adds the plugin's MCP connectors and skills with `wiqd plugin add connector` and `wiqd plugin add skill`.
- **Otherwise**, the Almanac plugin page has a **Download .zip** button that produces a ready-to-edit WIQD project for that plugin, and shows the commands to run next. The project is laid out the way `wiqd plugin create` writes it.
- **From scratch**, use `wiqd plugin create --name "<name>"` and then add only the skills and connectors the user needs.

## 3. Make it theirs

In the new project:

1. In `appPackage/manifest.json`, replace the `developer` placeholders (name and URLs) with the user's own details.
2. Rewrite any skill instructions that came from another publisher. Skill files belong to their publishers. Use them for reference, but write original instructions for a plugin the user will ship, unless the licence in the project's `NOTICE.md` allows reuse.
3. If a connector needs OAuth, create the OAuth client registration first and put its reference ID in `env/.env.dev.user`. Never commit that file.
4. Check, provision and share:

   ```
   wiqd plugin validate --mode source --env dev
   wiqd auth login --interactive
   wiqd plugin provision --env dev
   wiqd plugin share --env dev --scope users --email <the user's address>
   ```

   Confirm the audience with the user before sharing. Tenant-wide sharing needs their explicit approval.

## Notes

- Use the `wiqd` skill for anything about the WIQD commands themselves; this skill only decides what to build on.
- Never publish or share a plugin on the user's behalf without them asking for it.
- The Almanac is unofficial and may lag the live catalog by a day. Plugins can change or disappear, so tell the user which version of the match they based theirs on.
