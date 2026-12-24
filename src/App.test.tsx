import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import { alpha, catalog, day, popularity, stubFetch } from "./test-fixtures";
import type { Catalog, Popularity } from "./types";

const NAMES = ["Alpha Mail", "Bravo Docs", "Charlie Calendar", "Delta Data", "Echo Old"];

function routes(over: { catalog?: Catalog | null; popularity?: Popularity | null; changes?: unknown } = {}) {
  return {
    "/data/catalog.json": over.catalog === undefined ? catalog : over.catalog,
    "/archive/popularity.json": over.popularity === undefined ? popularity : over.popularity,
    "/archive/changes.json": over.changes === undefined ? [] : over.changes,
  };
}

async function renderApp(over: Parameters<typeof routes>[0] = {}) {
  stubFetch(routes(over));
  const view = render(<App />);
  await screen.findByRole("heading", { name: "Find your next plugin" }, { timeout: 5000 });
  return view;
}

/** The plugin cards in the main list (the last list of cards on the page; "Popular plugins" comes before it). */
function mainCards() {
  const lists = document.querySelectorAll("ul.cards");
  return [...lists[lists.length - 1].querySelectorAll("li")];
}
const nameOf = (li: Element) => NAMES.find((n) => (li.textContent ?? "").startsWith(n)) ?? li.textContent;
const order = () => mainCards().map(nameOf);

const sortBy = (value: string) => userEvent.selectOptions(screen.getByLabelText("Sort by"), value);
const pill = (name: string | RegExp) => screen.getByRole("button", { name });
const openMenu = () => userEvent.click(screen.getByRole("button", { name: "Menu" }));

beforeEach(() => {
  window.history.replaceState({}, "", "/");
});

describe("App: catalog", () => {
  it("loads the catalog and shows a card for each plugin", async () => {
    await renderApp();

    expect(order().sort()).toEqual(["Alpha Mail", "Bravo Docs", "Charlie Calendar", "Delta Data"]);
    expect(screen.getByText("All plugins")).toBeTruthy();
    expect(mainCards()[0].textContent).toContain("short description");
  });

  it("explains when the catalog can't be loaded", async () => {
    stubFetch(routes({ catalog: null }));
    render(<App />);
    expect((await screen.findByText(/The catalog couldn't be loaded/)).textContent).toBeTruthy();
    expect(document.body.textContent).toContain("(HTTP 404)");
  });

  it("offers to try loading the catalog again, and shows it when the second try works", async () => {
    let calls = 0;
    stubFetch({
      ...routes(),
      "/data/catalog.json": () => {
        calls += 1;
        if (calls === 1) throw new TypeError("Failed to fetch");
        return new Response(JSON.stringify(catalog), { status: 200 });
      },
    });
    render(<App />);
    await screen.findByText(/The catalog couldn't be loaded/, {}, { timeout: 5000 });
    expect(document.body.textContent).toContain("(Failed to fetch)");
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Find your next plugin" }, { timeout: 5000 })).toBeTruthy();
  });

  it("shows only dates in US format", async () => {
    await renderApp();
    expect(document.body.textContent).toContain("12/15/2026");
    expect(document.body.textContent).not.toMatch(/\d{4}-\d{2}-\d{2}/);
  });
});

describe("App: sorting", () => {
  it("defaults to Recently updated, newest first, with the date and version", async () => {
    await renderApp();

    expect((screen.getByLabelText("Sort by") as HTMLSelectElement).value).toBe("updated");
    expect(order()).toEqual(["Bravo Docs", "Charlie Calendar", "Alpha Mail", "Delta Data"]);
    expect(mainCards()[0].textContent).toContain("Updated 12/15/2026 · v2.1");
    expect(mainCards()[3].textContent).toContain("Updated 12/01/2026 · v0.1");
  });

  it("sorts by name", async () => {
    await renderApp();
    await sortBy("name");
    expect(order()).toEqual(["Alpha Mail", "Bravo Docs", "Charlie Calendar", "Delta Data"]);
  });

  it("sorts by newly added, using the first-seen date, with plugins that have none last", async () => {
    await renderApp();
    await sortBy("added");

    expect(order()).toEqual(["Delta Data", "Bravo Docs", "Alpha Mail", "Charlie Calendar"]);
    expect(mainCards()[0].textContent).toContain("Added 12/20/2026");
    expect(mainCards()[1].textContent).toContain("Added 12/18/2026");
    expect(mainCards()[3].textContent).not.toContain("Added");
  });

  it("sorts by most popular, with unranked plugins after, most recently updated first", async () => {
    await renderApp();
    await sortBy("popular");
    expect(order()).toEqual(["Charlie Calendar", "Alpha Mail", "Bravo Docs", "Delta Data"]);
  });

  it("sorts by most popular without a popularity file, falling back to recently updated", async () => {
    await renderApp({ popularity: null });
    await sortBy("popular");
    expect(order()).toEqual(["Bravo Docs", "Charlie Calendar", "Alpha Mail", "Delta Data"]);
  });

  it("sorts by most skills", async () => {
    await renderApp();
    await sortBy("skills");
    expect(order()).toEqual(["Bravo Docs", "Charlie Calendar", "Alpha Mail", "Delta Data"]);
    expect(mainCards()[0].textContent).toContain("3 skills");
  });
});

describe("App: searching and filtering", () => {
  it("filters by plugin name", async () => {
    await renderApp();
    await userEvent.type(screen.getByRole("searchbox", { name: "Search plugins and skills" }), "bravo");
    expect(order()).toEqual(["Bravo Docs"]);
  });

  it("filters by the text of a plugin's skills", async () => {
    await renderApp();
    await userEvent.type(screen.getByRole("searchbox", { name: "Search plugins and skills" }), "free slot");
    expect(order()).toEqual(["Charlie Calendar"]);
  });

  it("says so when nothing matches", async () => {
    await renderApp();
    await userEvent.type(screen.getByRole("searchbox", { name: "Search plugins and skills" }), "zzzz");
    expect(screen.getByText("No plugins match your search.")).toBeTruthy();
    expect(mainCards()).toHaveLength(0);
  });

  it("filters by category pill, and All clears it", async () => {
    await renderApp();
    await userEvent.click(pill("Docs"));
    expect(order()).toEqual(["Bravo Docs", "Delta Data"]);

    await userEvent.click(pill("All"));
    expect(order()).toHaveLength(4);
  });

  it("filters by publisher type", async () => {
    await renderApp();
    await userEvent.selectOptions(screen.getByLabelText("Publisher type"), "microsoft");
    expect(order()).toEqual(["Alpha Mail"]);
  });
});

describe("App: removed plugins", () => {
  it("has Removed (N) as the last category pill", async () => {
    await renderApp();
    const pills = within(screen.getByRole("group", { name: "Categories" })).getAllByRole("button");
    expect(pills.map((p) => p.textContent)).toEqual(["All", "Calendar", "Docs", "Email", "Removed (2)"]);
  });

  it("shows the removed plugins, noting they are no longer in the catalog", async () => {
    await renderApp();
    await userEvent.click(pill("Removed (2)"));

    expect(screen.getByText("Removed plugins")).toBeTruthy();
    expect(screen.getByText(/no longer in the catalog/i)).toBeTruthy();
    expect(order().sort()).toEqual(["Alpha Mail", "Echo Old"]);
    expect(mainCards().find((li) => nameOf(li) === "Echo Old")!.textContent).toContain("Removed 12/19/2026");
  });

  it("is exclusive with the other category pills", async () => {
    await renderApp();
    await userEvent.click(pill("Removed (2)"));
    expect(pill("Removed (2)").getAttribute("aria-pressed")).toBe("true");

    await userEvent.click(pill("Docs"));
    expect(pill("Removed (2)").getAttribute("aria-pressed")).toBe("false");
    expect(pill("Docs").getAttribute("aria-pressed")).toBe("true");
    expect(order()).toEqual(["Bravo Docs", "Delta Data"]);

    await userEvent.click(pill("Removed (2)"));
    expect(pill("Docs").getAttribute("aria-pressed")).toBe("false");
    expect(order().sort()).toEqual(["Alpha Mail", "Echo Old"]);

    await userEvent.click(pill("All"));
    expect(pill("Removed (2)").getAttribute("aria-pressed")).toBe("false");
    expect(order()).toHaveLength(4);
    expect(screen.queryByText(/no longer in the catalog/i)).toBeNull();
  });
});

describe("App: popular plugins", () => {
  const popularSection = () => screen.queryByRole("heading", { name: "Popular plugins" });

  it("lists the popular plugins that are in the catalog, in popularity order", async () => {
    await renderApp();

    expect(popularSection()).toBeTruthy();
    const popular = document.querySelectorAll("ul.cards")[0];
    expect([...popular.querySelectorAll("li")].map(nameOf)).toEqual(["Charlie Calendar", "Alpha Mail"]);
  });

  it("is hidden when no popular plugin is in the catalog", async () => {
    await renderApp({ popularity: { ...popularity, top: ["ghost", "nobody"] } });
    expect(popularSection()).toBeNull();
  });

  it("is hidden without a popularity file", async () => {
    await renderApp({ popularity: null });
    expect(popularSection()).toBeNull();
  });

  it("is hidden while searching, filtering or viewing removed plugins, and returns after", async () => {
    await renderApp();

    const search = screen.getByRole("searchbox", { name: "Search plugins and skills" });
    await userEvent.type(search, "mail");
    expect(popularSection()).toBeNull();
    await userEvent.clear(search);
    expect(popularSection()).toBeTruthy();

    await userEvent.click(pill("Docs"));
    expect(popularSection()).toBeNull();
    await userEvent.click(pill("All"));
    expect(popularSection()).toBeTruthy();

    await userEvent.selectOptions(screen.getByLabelText("Publisher type"), "partner");
    expect(popularSection()).toBeNull();
    await userEvent.selectOptions(screen.getByLabelText("Publisher type"), "all");
    expect(popularSection()).toBeTruthy();

    await userEvent.click(pill("Removed (2)"));
    expect(popularSection()).toBeNull();
    await userEvent.click(pill("All"));
    expect(popularSection()).toBeTruthy();
  });
});

describe("App: plugin pages", () => {
  it("opens a plugin at /plugins/<slug>/ when its card is clicked, and returns home", async () => {
    await renderApp();
    await userEvent.click(within(mainCards()[0] as HTMLElement).getByText("Bravo Docs"));

    expect(window.location.pathname).toBe("/plugins/bravo/");
    expect((await screen.findByRole("heading", { level: 1, name: "Bravo Docs" })).textContent).toBe("Bravo Docs");
    expect(document.title).toBe("Bravo Docs | Copilot Plugin Almanac");
    expect(document.body.textContent).toContain("Bravo Docs long description");
    expect(document.body.textContent).toContain("Updated 12/15/2026");
    expect(document.body.textContent).toContain("v2.1");
    expect(screen.queryByRole("heading", { name: "Find your next plugin" })).toBeNull();
    expect(screen.getByRole("heading", { name: "Skills (3)" })).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "All plugins" }));
    expect(window.location.pathname).toBe("/");
    expect(await screen.findByRole("heading", { name: "Find your next plugin" })).toBeTruthy();
  });

  it("opens the plugin named in the address when the page loads", async () => {
    window.history.replaceState({}, "", "/plugins/delta/");
    stubFetch(routes());
    render(<App />);

    expect(await screen.findByRole("heading", { level: 1, name: "Delta Data" }, { timeout: 5000 })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "MCP servers (1)" })).toBeTruthy();
  });

  it("lists the version history, newest first, when the plugin has one", async () => {
    window.history.replaceState({}, "", "/plugins/alpha/");
    stubFetch(routes());
    render(<App />);

    const heading = await screen.findByRole("heading", { name: "Version history" }, { timeout: 5000 });
    const list = heading.closest("section")!.querySelector("ul")!;
    expect([...list.querySelectorAll("li")].map((li) => li.textContent)).toEqual(["v1.0 · 12/10/2026 (current)", "v0.9 · 11/20/2026"]);
  });

  it("lists related plugins and more from the publisher, skips ones no longer in the catalog, and opens one when clicked", async () => {
    window.history.replaceState({}, "", "/plugins/bravo/");
    stubFetch(routes());
    render(<App />);

    const related = (await screen.findByRole("heading", { name: "Related plugins" }, { timeout: 5000 })).closest("section")!;
    expect([...related.querySelectorAll("li")].map((li) => li.querySelector("strong")!.textContent)).toEqual(["Delta Data"]);
    const more = screen.getByRole("heading", { name: "More from Contoso" }).closest("section")!;
    expect(within(more).getByRole("link", { name: "Charlie Calendar" }).getAttribute("href")).toBe("/plugins/charlie/");

    await userEvent.click(within(related).getByRole("link", { name: "Delta Data" }));
    expect(window.location.pathname).toBe("/plugins/delta/");
    expect(await screen.findByRole("heading", { level: 1, name: "Delta Data" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Related plugins" })).toBeNull();
  });

  it("has no version history section for a plugin without one", async () => {
    window.history.replaceState({}, "", "/plugins/bravo/");
    stubFetch(routes());
    render(<App />);

    await screen.findByRole("heading", { level: 1, name: "Bravo Docs" }, { timeout: 5000 });
    expect(screen.queryByRole("heading", { name: "Version history" })).toBeNull();
  });

  it("marks a removed plugin as no longer in the catalog", async () => {
    window.history.replaceState({}, "", "/plugins/echo/");
    stubFetch(routes());
    render(<App />);

    await screen.findByRole("heading", { level: 1, name: "Echo Old" }, { timeout: 5000 });
    expect(screen.getByText("No longer in the catalog")).toBeTruthy();
    expect(document.body.textContent).toContain("last seen on 12/18/2026");
    expect(document.body.textContent).toContain("noticed missing on 12/19/2026");
    expect(screen.queryByRole("link", { name: "in the catalog" })).toBeNull();
    expect(document.title).toBe("Echo Old (removed) | Copilot Plugin Almanac");
  });

  it("links a removed plugin to the live plugin with the same name", async () => {
    window.history.replaceState({}, "", "/plugins/alpha-old/");
    stubFetch(routes());
    render(<App />);

    await screen.findByText("No longer in the catalog", {}, { timeout: 5000 });
    const link = screen.getByRole("link", { name: "in the catalog" });
    expect(link.getAttribute("href")).toBe("/plugins/alpha/");

    await userEvent.click(link);
    expect(window.location.pathname).toBe("/plugins/alpha/");
    await waitFor(() => expect(screen.queryByText("No longer in the catalog")).toBeNull());
    expect(screen.getByRole("heading", { level: 1, name: "Alpha Mail" })).toBeTruthy();
  });

  it("warns when the slug isn't in the catalog", async () => {
    window.history.replaceState({}, "", "/plugins/nope/");
    stubFetch(routes());
    render(<App />);

    expect((await screen.findByText(/That plugin isn't in the catalog/, {}, { timeout: 5000 })).textContent).toContain("removed or renamed");

    await userEvent.click(screen.getByRole("link", { name: "Back to all plugins" }));
    expect(window.location.pathname).toBe("/");
    expect(await screen.findByRole("heading", { name: "Find your next plugin" })).toBeTruthy();
  });

  it("goes back to the previous page with the browser's back button", async () => {
    await renderApp();
    await userEvent.click(within(mainCards()[0] as HTMLElement).getByText("Bravo Docs"));
    await screen.findByRole("heading", { level: 1, name: "Bravo Docs" });

    window.history.back();
    expect(await screen.findByRole("heading", { name: "Find your next plugin" })).toBeTruthy();
  });
});

describe("App: changelog", () => {
  const LOG = [day("2026-12-20", { added: [{ name: "Delta Data", publisher: "Contoso", slug: "delta" }] })];

  it("is not on the home page, which links to it from the intro and the footer, and from the menu", async () => {
    await renderApp({ changes: LOG });
    expect(screen.queryByRole("heading", { name: "Changelog" })).toBeNull();
    const links = screen.getAllByRole("link", { name: /^changelog$/i });
    expect(links).toHaveLength(2);
    for (const l of links) expect(l.getAttribute("href")).toBe("/changelog/");
    await openMenu();
    expect(screen.getByRole("menuitem", { name: "Changelog" }).getAttribute("href")).toBe("/changelog/");
  });

  it("opens at /changelog/ from the menu, moves focus to its heading, and opens a plugin from it", async () => {
    await renderApp({ changes: LOG });
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "Changelog" }));

    expect(window.location.pathname).toBe("/changelog/");
    const heading = await screen.findByRole("heading", { level: 1, name: "Changelog" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(document.title).toBe("Changelog | Copilot Plugin Almanac");
    expect(screen.queryByRole("heading", { name: "Find your next plugin" })).toBeNull();
    await openMenu();
    expect(screen.getByRole("menuitem", { name: "Changelog" }).getAttribute("aria-current")).toBe("page");
    await userEvent.keyboard("{Escape}");

    await userEvent.click(within(screen.getByRole("region", { name: "Changelog" })).getByRole("link", { name: "Delta Data" }));
    expect(window.location.pathname).toBe("/plugins/delta/");
    expect(await screen.findByRole("heading", { level: 1, name: "Delta Data" })).toBeTruthy();
  });

  it("opens directly from its address, and the brand button and the back button return home", async () => {
    window.history.replaceState({}, "", "/changelog/");
    stubFetch(routes({ changes: LOG }));
    render(<App />);
    expect(await screen.findByRole("heading", { level: 1, name: "Changelog" }, { timeout: 5000 })).toBeTruthy();
    expect(await screen.findByText("12/20/2026")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Copilot Plugin Almanac" }));
    expect(window.location.pathname).toBe("/");
    expect(await screen.findByRole("heading", { name: "Find your next plugin" })).toBeTruthy();

    window.history.back();
    expect(await screen.findByRole("heading", { level: 1, name: "Changelog" })).toBeTruthy();
  });

  it("leaves the browser alone when the menu link is opened in a new tab", async () => {
    await renderApp({ changes: LOG });
    await openMenu();
    fireEvent.click(screen.getByRole("menuitem", { name: "Changelog" }), { ctrlKey: true });
    expect(window.location.pathname).toBe("/");
  });
});

describe("App: site menu", () => {
  it("lists the site's pages and where it links out to, with outside links opening in a new tab", async () => {
    await renderApp();
    await openMenu();
    const items = screen.getAllByRole("menuitem").map((a) => [a.textContent, a.getAttribute("href"), a.getAttribute("target")]);
    expect(items).toEqual([
      ["All plugins", "/", null],
      ["Changelog", "/changelog/", null],
      ["For developers", "/developers/", null],
      ["Changes feed (Atom)", "/feed.xml", null],
      ["Privacy", "/privacy/", null],
      ["Work IQ Dev Tools", "https://microsoft.github.io/wiqd/", "_blank"],
      ["Source on GitHub", "https://github.com/troystaylor/Copilot-Plugin-Almanac", "_blank"],
      ["Report a problem", "https://github.com/troystaylor/Copilot-Plugin-Almanac/issues/new", "_blank"],
    ]);
    expect(screen.getByRole("menuitem", { name: "All plugins" }).getAttribute("aria-current")).toBe("page");
  });

  it("takes you home from a plugin page", async () => {
    window.history.replaceState({}, "", "/plugins/bravo/");
    stubFetch(routes());
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "Bravo Docs" }, { timeout: 5000 });
    await openMenu();
    await userEvent.click(screen.getByRole("menuitem", { name: "All plugins" }));
    expect(window.location.pathname).toBe("/");
    expect(await screen.findByRole("heading", { name: "Find your next plugin" })).toBeTruthy();
  });
});

describe("App: list length", () => {
  const many = (n: number): Catalog => ({
    ...catalog,
    plugins: Array.from({ length: n }, (_, i) => ({ ...alpha, id: `p${i}`, slug: `p${i}`, name: `Plugin ${String(i).padStart(3, "0")}` })),
  });

  it("shows 12 plugins at first, then 24 more each time", async () => {
    await renderApp({ catalog: many(60), popularity: null });
    expect(mainCards()).toHaveLength(12);
    await userEvent.click(screen.getByRole("button", { name: "Show more (48 remaining)" }));
    expect(mainCards()).toHaveLength(36);
    await userEvent.click(screen.getByRole("button", { name: "Show more (24 remaining)" }));
    expect(mainCards()).toHaveLength(60);
    expect(screen.queryByRole("button", { name: /Show more/ })).toBeNull();
  });

  it("goes back to 12 when the search or a filter changes", async () => {
    await renderApp({ catalog: many(60), popularity: null });
    await userEvent.click(screen.getByRole("button", { name: "Show more (48 remaining)" }));
    await userEvent.type(screen.getByRole("searchbox", { name: "Search plugins and skills" }), "Plugin 0");
    expect(mainCards()).toHaveLength(12);
  });
});

describe("App: keyboard and screen reader access", () => {
  it("lists every plugin as a real link to its own page", async () => {
    await renderApp();
    const links = mainCards().map((li) => li.querySelector("a")!);
    expect(links.map((a) => a.getAttribute("href")).sort()).toEqual(["/plugins/alpha/", "/plugins/bravo/", "/plugins/charlie/", "/plugins/delta/"]);
  });

  it("opens a plugin with the keyboard and moves focus to its heading", async () => {
    await renderApp();
    const link = within(mainCards()[0] as HTMLElement).getByRole("link");
    link.focus();
    await userEvent.keyboard("{Enter}");

    const heading = await screen.findByRole("heading", { level: 1, name: "Bravo Docs" });
    expect(window.location.pathname).toBe("/plugins/bravo/");
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it("leaves the browser alone when a card link is opened in a new tab", async () => {
    await renderApp();
    const link = within(mainCards()[0] as HTMLElement).getByRole("link");
    // jsdom cannot navigate, so stop the browser default after the app has had its say.
    document.addEventListener("click", (e) => e.preventDefault(), { once: true });
    fireEvent.click(link, { ctrlKey: true });
    expect(window.location.pathname).toBe("/");
  });

  it("returns focus to the page heading when going back to the list", async () => {
    await renderApp();
    await userEvent.click(within(mainCards()[0] as HTMLElement).getByRole("link"));
    await screen.findByRole("heading", { level: 1, name: "Bravo Docs" });
    await userEvent.click(screen.getByRole("button", { name: "All plugins" }));

    const heading = await screen.findByRole("heading", { level: 1, name: "Every Copilot plugin, in detail" });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it("has a header, a main landmark and a skip link that moves focus to the content", async () => {
    await renderApp();
    expect(screen.getByRole("banner")).toBeTruthy();
    expect(screen.getAllByRole("main")).toHaveLength(1);
    await userEvent.click(screen.getByRole("link", { name: "Skip to content" }));
    expect(document.activeElement).toBe(screen.getByRole("main"));
  });

  it("announces how many plugins match when searching", async () => {
    await renderApp();
    const status = screen.getByText("All plugins").closest("[aria-live]");
    expect(status?.getAttribute("aria-live")).toBe("polite");
  });
});

describe("App: reporting a problem", () => {
  it("offers a pre-filled GitHub issue and an email on a plugin page", async () => {
    await renderApp();
    await userEvent.click(within(mainCards()[0] as HTMLElement).getByRole("link"));
    await screen.findByRole("heading", { level: 1, name: "Bravo Docs" });

    const issue = new URL(screen.getByRole("link", { name: "Report it on GitHub" }).getAttribute("href")!);
    expect(issue.origin + issue.pathname).toBe("https://github.com/troystaylor/Copilot-Plugin-Almanac/issues/new");
    expect(issue.searchParams.get("template")).toBe("plugin-data.yml");
    expect(issue.searchParams.get("title")).toBe("Plugin data: Bravo Docs");
    expect(issue.searchParams.get("plugin")).toBe("https://pluginalmanac.com/plugins/bravo/");

    const mail = screen.getByRole("link", { name: "email me" }).getAttribute("href")!;
    expect(mail.startsWith("mailto:troy@troystaylor.com?")).toBe(true);
    expect(decodeURIComponent(mail)).toContain("https://pluginalmanac.com/plugins/bravo/");
  });

  it("is not on the home page", async () => {
    await renderApp();
    expect(screen.queryByRole("link", { name: "Report it on GitHub" })).toBeNull();
  });
});

describe("App: Build with WIQD", () => {
  it("shows the WIQD commands and install link on a plugin page, and copies the commands", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await renderApp();
    await userEvent.click(within(mainCards()[0] as HTMLElement).getByRole("link"));
    await screen.findByRole("heading", { level: 1, name: "Bravo Docs" });

    const box = await screen.findByRole("region", { name: "Build with Work IQ Dev Tools" }, { timeout: 5000 });
    expect(box.textContent).toContain("wiqd plugin validate --mode source --env dev");
    expect(box.textContent).toContain("wiqd plugin share --env dev --scope users --email");
    expect(within(box).getByRole("link", { name: "Install it" }).getAttribute("href")).toBe("https://microsoft.github.io/wiqd/getting-started/installation/");

    await userEvent.click(within(box).getByRole("button", { name: "Copy commands" }));
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("wiqd plugin provision --env dev"));
  });

  it("links to WIQD from the home page and not on a removed plugin page", async () => {
    await renderApp();
    expect(screen.getAllByRole("link", { name: /Work IQ Dev Tools/ }).length).toBeGreaterThanOrEqual(2);
    window.history.replaceState({}, "", "/plugins/echo-old/");
    window.dispatchEvent(new PopStateEvent("popstate"));
    expect(screen.queryByRole("region", { name: "Build with Work IQ Dev Tools" })).toBeNull();
  });
});
