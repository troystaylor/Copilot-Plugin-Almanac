import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Changelog } from "./Changelog";
import { catalog, day, delta, stubFetch } from "./test-fixtures";

const dayHeadings = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);

describe("Changelog", () => {
  it("lists the newest day first, whatever order the log is in", async () => {
    stubFetch({
      "/archive/changes.json": [
        day("2026-12-03", { added: [{ name: "Delta Data", publisher: "Contoso", slug: "delta", summary: "Reads data" }] }),
        day("2026-12-20", { removed: [{ name: "Echo Old", publisher: "Contoso", slug: "echo-old" }] }),
        day("2026-12-10", { updated: [{ name: "Alpha Mail", publisher: "Contoso", slug: "alpha", reasons: ["version 0.9 → 1.0"] }] }),
      ],
    });
    render(<Changelog catalog={catalog} onOpen={() => {}} />);

    await screen.findByRole("heading", { level: 1, name: "Changelog" });
    expect(dayHeadings()).toEqual(["12/20/2026", "12/10/2026", "12/03/2026"]);
  });

  it("shows added, updated and removed plugins with their real reasons", async () => {
    stubFetch({
      "/archive/changes.json": [
        day("2026-12-10", {
          added: [{ name: "Delta Data", publisher: "Contoso", slug: "delta", summary: "Reads data" }],
          updated: [{ name: "Alpha Mail", publisher: "Contoso", slug: "alpha", reasons: ["version 0.9 → 1.0", "2 skills added"] }],
          removed: [{ name: "Echo Old", publisher: "Contoso", slug: "echo" }],
        }),
      ],
    });
    render(<Changelog catalog={catalog} onOpen={() => {}} />);

    await screen.findByText("New (1)");
    expect(screen.getByText("Updated (1)")).toBeTruthy();
    expect(screen.getByText("Removed (1)")).toBeTruthy();
    expect(screen.getByText("Reads data")).toBeTruthy();
    expect(screen.getByText("version 0.9 → 1.0; 2 skills added")).toBeTruthy();
  });

  it("opens a plugin from the log without leaving the page", async () => {
    stubFetch({ "/archive/changes.json": [day("2026-12-10", { added: [{ name: "Delta Data", publisher: "Contoso", slug: "delta" }] })] });
    const onOpen = vi.fn();
    render(<Changelog catalog={catalog} onOpen={onOpen} />);

    await userEvent.click(await screen.findByRole("link", { name: "Delta Data" }));
    expect(onOpen).toHaveBeenCalledWith(delta);
  });

  it("collapses plugins that were only republished into one line instead of rows", async () => {
    stubFetch({
      "/archive/changes.json": [
        day("2026-12-10", {
          updated: [
            { name: "Alpha Mail", publisher: "Contoso", slug: "alpha", reasons: ["republished with no change to version, skills or server"] },
            { name: "Bravo Docs", publisher: "Contoso", slug: "bravo", reasons: ["republished"] },
            { name: "Charlie Calendar", publisher: "Contoso", slug: "charlie", reasons: ["version 2.9 → 3.0"] },
            // One real reason alongside a republish is still a real change.
            { name: "Delta Data", publisher: "Contoso", slug: "delta", reasons: ["republished", "1 skill added"] },
          ],
        }),
      ],
    });
    render(<Changelog catalog={catalog} onOpen={() => {}} />);

    await screen.findByText("Updated (2)");
    const rows = within(screen.getByRole("list")).getAllByRole("listitem");
    expect(rows.map((r) => r.textContent)).toEqual(["Charlie Calendar version 2.9 → 3.0", "Delta Data republished; 1 skill added"]);

    const quiet = screen.getByText(/Also republished with no visible change/);
    expect(quiet.textContent).toBe("Also republished with no visible change (2): Alpha Mail, Bravo Docs");
    expect(within(quiet).getByRole("link", { name: "Alpha Mail" })).toBeTruthy();
  });

  it("still heads a day whose only entries were quiet republishes", async () => {
    stubFetch({
      "/archive/changes.json": [
        day("2026-12-10", { updated: [{ name: "Alpha Mail", publisher: "Contoso", slug: "alpha", reasons: ["republished"] }] }),
      ],
    });
    render(<Changelog catalog={catalog} onOpen={() => {}} />);

    await screen.findByText("12/10/2026");
    expect(screen.queryByText(/^Updated \(/)).toBeNull();
    expect(screen.getByText(/Also republished with no visible change \(1\)/)).toBeTruthy();
  });

  it("shows 7 days, then earlier days on request", async () => {
    const days = Array.from({ length: 9 }, (_, i) => day(`2026-12-0${i + 1}`, { added: [{ name: "Delta Data", publisher: "Contoso", slug: "delta" }] }));
    stubFetch({ "/archive/changes.json": days });
    render(<Changelog catalog={catalog} onOpen={() => {}} />);

    await screen.findByRole("heading", { level: 1, name: "Changelog" });
    expect(dayHeadings()).toHaveLength(7);
    expect(dayHeadings()[0]).toBe("12/09/2026");
    expect(dayHeadings()[6]).toBe("12/03/2026");

    await userEvent.click(screen.getByRole("button", { name: "Show earlier days (2 more)" }));
    expect(dayHeadings()).toHaveLength(9);
    expect(dayHeadings()[8]).toBe("12/01/2026");
    expect(screen.queryByRole("button", { name: /Show earlier days/ })).toBeNull();
  });

  it("does not offer earlier days when there are 7 or fewer", async () => {
    const days = Array.from({ length: 7 }, (_, i) => day(`2026-12-0${i + 1}`, { added: [{ name: "Delta Data", publisher: "Contoso", slug: "delta" }] }));
    stubFetch({ "/archive/changes.json": days });
    render(<Changelog catalog={catalog} onOpen={() => {}} />);

    await screen.findByRole("heading", { level: 1, name: "Changelog" });
    expect(screen.queryByRole("button", { name: /Show earlier days/ })).toBeNull();
  });

  it("says so when the log is empty", async () => {
    const fetchMock = stubFetch({ "/archive/changes.json": [] });
    const { container } = render(<Changelog catalog={catalog} onOpen={() => {}} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith("/archive/changes.json"));
    await new Promise((r) => setTimeout(r, 0));
    expect(container.textContent).toContain("No changes have been recorded yet.");
  });

  it("says so when the log is missing (404)", async () => {
    const fetchMock = stubFetch({});
    const { container } = render(<Changelog catalog={catalog} onOpen={() => {}} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container.textContent).toContain("No changes have been recorded yet.");
  });

  it("says so when the request fails", async () => {
    const fetchMock = stubFetch({
      "/archive/changes.json": () => {
        throw new TypeError("network down");
      },
    });
    const { container } = render(<Changelog catalog={catalog} onOpen={() => {}} />);

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 0));
    expect(container.textContent).toContain("No changes have been recorded yet.");
  });
});
