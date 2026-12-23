// Accessibility regression checks with axe-core on the rendered app. jsdom has no layout, so colour contrast and
// target size are checked separately in a real browser (see IMPLEMENTATION-PLAN.md). The Fluent focus helper's hidden
// focus-guard elements trip aria-hidden-focus, which is a known false positive, so that rule is left out.
import axe from "axe-core";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { App } from "./App";
import { catalog, day, popularity, stubFetch } from "./test-fixtures";

beforeEach(() => {
  window.history.replaceState({}, "", "/");
});

async function violations(skip: string[] = []) {
  const result = await axe.run(document.body, {
    rules: { "color-contrast": { enabled: false }, "aria-hidden-focus": { enabled: false }, "target-size": { enabled: false }, ...Object.fromEntries(skip.map((r) => [r, { enabled: false }])) },
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] },
  });
  return result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`);
}

async function renderApp(path = "/") {
  window.history.replaceState({}, "", path);
  stubFetch({
    "/data/catalog.json": catalog,
    "/archive/popularity.json": popularity,
    "/archive/changes.json": [day("2026-12-20", { added: [{ name: "Delta Data", publisher: "Contoso", slug: "delta", summary: "New." }], updated: [{ name: "Alpha Mail", publisher: "Contoso", slug: "alpha", reasons: ["version 1 to 2"] }] })],
  });
  render(<App />);
}

describe("accessibility (axe)", () => {
  it("the home page, with the Popular section and list, has no violations", async () => {
    await renderApp();
    await screen.findByRole("heading", { name: "Find your next plugin" }, { timeout: 5000 });
    expect(await violations()).toEqual([]);
  });

  it("the changelog page has no violations", async () => {
    await renderApp("/changelog/");
    await screen.findByRole("heading", { level: 1, name: "Changelog" }, { timeout: 5000 });
    await screen.findByText("12/20/2026");
    expect(await violations()).toEqual([]);
  });

  it("the removed list has no violations", async () => {
    await renderApp();
    await screen.findByRole("heading", { name: "Find your next plugin" }, { timeout: 5000 });
    await userEvent.click(screen.getByRole("button", { name: /^Removed/ }));
    expect(await violations()).toEqual([]);
  });

  it("a plugin page has no violations", async () => {
    await renderApp("/plugins/bravo/");
    await screen.findByRole("heading", { level: 1, name: "Bravo Docs" }, { timeout: 5000 });
    expect(await violations()).toEqual([]);
  });

  it("a removed plugin page has no violations", async () => {
    await renderApp("/plugins/echo-old/");
    await screen.findByRole("heading", { level: 1 }, { timeout: 5000 });
    expect(await violations()).toEqual([]);
  });

  it("the open site menu has no violations", async () => {
    await renderApp();
    await screen.findByRole("heading", { name: "Find your next plugin" }, { timeout: 5000 });
    await userEvent.click(screen.getByRole("button", { name: "Menu" }));
    await screen.findByRole("menu");
    // A menu opens in a portal outside the page landmarks, which the "region" rule reports for every popup.
    expect(await violations(["region"])).toEqual([]);
  });

  it("the open signup dialog has no violations", async () => {
    await renderApp();
    fireEvent.click(await screen.findByRole("button", { name: "Weekly digest" }, { timeout: 5000 }));
    await screen.findByRole("dialog", {}, { timeout: 5000 });
    expect(await violations()).toEqual([]);
  });
});
