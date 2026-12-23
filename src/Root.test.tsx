import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Root } from "./Root";
import { catalog, popularity, stubFetch } from "./test-fixtures";

beforeEach(() => {
  window.history.replaceState({}, "", "/");
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {} }));
  stubFetch({ "/data/catalog.json": catalog, "/archive/popularity.json": popularity, "/archive/changes.json": [] });
});

describe("Root", () => {
  it("styles only the page, so a menu or dialog does not paint a full-screen background over it", async () => {
    render(<Root />);
    await screen.findByRole("heading", { name: "Find your next plugin" }, { timeout: 5000 });
    expect(document.querySelectorAll(".root")).toHaveLength(1);

    await userEvent.click(screen.getByRole("button", { name: "Menu" }));
    await screen.findByRole("menu");
    expect(document.querySelectorAll(".root")).toHaveLength(1);
    expect(document.querySelector(".root")!.contains(screen.getByRole("menu"))).toBe(false);
    await userEvent.keyboard("{Escape}");

    fireEvent.click(screen.getByRole("button", { name: "Weekly digest" }));
    await screen.findByRole("dialog");
    expect(document.querySelectorAll(".root")).toHaveLength(1);
  });
});
