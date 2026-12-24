import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SubscribeDialog } from "./SubscribeForm";
import { stubFetch } from "./test-fixtures";

const config = vi.hoisted(() => ({ enabled: true }));
vi.mock("./config", () => ({
  get SUBSCRIBE_ENABLED() {
    return config.enabled;
  },
  SUBSCRIBE_URL: "https://subscribe.test/api/subscribe",
}));

const URL = "https://subscribe.test/api/subscribe";

// The first open in a run is slow (Fluent's dialog is loaded and animated), so wait longer than the default.
async function openDialog() {
  const button = await screen.findByRole("button", { name: "Weekly digest" }, { timeout: 5000 });
  // After a dialog has just closed, the first click can land before its exit animation has finished, so try again.
  for (let attempt = 1; ; attempt++) {
    // A plain click event is used because it is synchronous; a simulated pointer sequence occasionally lost the click
    // while Fluent was still setting up its focus handling.
    fireEvent.click(button);
    try {
      return await screen.findByRole("dialog", {}, { timeout: 2500 });
    } catch (e) {
      if (attempt >= 3) throw e;
    }
  }
}

async function submitEmail(email = "reader@example.com") {
  await userEvent.type(screen.getByRole("textbox", { name: "Email address" }), email);
  await userEvent.click(screen.getByRole("button", { name: "Subscribe" }));
}

const postedBody = (fetchMock: ReturnType<typeof stubFetch>) => JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string);

describe("SubscribeDialog", () => {
  it("renders nothing when signup is turned off", () => {
    config.enabled = false;
    try {
      const { container } = render(<SubscribeDialog />);
      expect(container.innerHTML).toBe("");
      expect(screen.queryByRole("button", { name: "Weekly digest" })).toBeNull();
    } finally {
      config.enabled = true;
    }
  });

  it("opens from the Weekly digest button", async () => {
    render(<SubscribeDialog />);
    expect(screen.queryByRole("dialog")).toBeNull();

    const dialog = await openDialog();
    expect(dialog.textContent).toContain("Get the weekly digest");
    expect(screen.getByRole("textbox", { name: "Email address" })).toBeTruthy();
  });

  it("links the privacy notice in the consent text", async () => {
    render(<SubscribeDialog />);
    const dialog = await openDialog();

    expect(dialog.textContent).toMatch(/you agree to receive a weekly email/);
    const link = screen.getByRole("link", { name: "privacy notice" });
    expect(link.getAttribute("href")).toBe("/privacy/");
  });

  it("keeps the honeypot field out of the accessibility tree and the tab order", async () => {
    render(<SubscribeDialog />);
    const dialog = await openDialog();

    const trap = dialog.querySelector<HTMLInputElement>("input[name=website]")!;
    expect(trap.getAttribute("aria-hidden")).toBe("true");
    expect(trap.tabIndex).toBe(-1);
    expect(trap.className).toBe("subscribe-trap");
    expect(screen.getAllByRole("textbox").map((t) => t.getAttribute("name"))).not.toContain("website");
  });

  it("posts the email, an empty honeypot and the consent version as JSON", async () => {
    const fetchMock = stubFetch({ [URL]: { ok: true, message: "Check your email to confirm." } });
    render(<SubscribeDialog />);
    await openDialog();
    await submitEmail();

    await screen.findByRole("status");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(URL);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    expect(postedBody(fetchMock)).toEqual({ email: "reader@example.com", website: "", consent: "weekly-digest-2026-12-24" });
  });

  const plugins = [
    { id: "id-alpha", name: "Alpha", publisher: "Contoso" },
    { id: "id-beta", name: "Beta", publisher: "Fabrikam" },
  ];

  it("posts the plugins the reader searched for and ticked, and asks for at least one", async () => {
    const fetchMock = stubFetch({ [URL]: { ok: true, message: "ok" } });
    render(<SubscribeDialog plugins={plugins} />);
    await openDialog();
    await userEvent.click(screen.getByRole("radio", { name: /Only plugins I choose/ }));
    await submitEmail();
    expect((await screen.findByRole("alert")).textContent).toContain("Choose at least one plugin");
    expect(fetchMock).not.toHaveBeenCalled();

    await userEvent.type(screen.getByRole("searchbox", { name: "Search plugins" }), "fabri{Enter}");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("checkbox", { name: "Alpha (Contoso)" })).toBeNull();
    await userEvent.click(screen.getByRole("checkbox", { name: "Beta (Fabrikam)" }));
    await userEvent.click(screen.getByRole("button", { name: "Subscribe" }));

    await screen.findByRole("status");
    expect(postedBody(fetchMock).plugins).toEqual(["id-beta"]);
  });

  it("starts with the plugin it was opened from already chosen", async () => {
    const fetchMock = stubFetch({ [URL]: { ok: true, message: "ok" } });
    render(<SubscribeDialog plugins={plugins} preselect="id-alpha" trigger={<button type="button">Email me updates</button>} />);
    fireEvent.click(screen.getByRole("button", { name: "Email me updates" }));
    const box = await screen.findByRole<HTMLInputElement>("checkbox", { name: "Alpha (Contoso)" }, { timeout: 5000 });
    expect(box.checked).toBe(true);
    await submitEmail();

    await screen.findByRole("status");
    expect(postedBody(fetchMock).plugins).toEqual(["id-alpha"]);
  });

  it("sends whatever a bot typed into the honeypot so the server can reject it", async () => {
    const fetchMock = stubFetch({ [URL]: { ok: true, message: "ok" } });
    render(<SubscribeDialog />);
    const dialog = await openDialog();
    fireEvent.change(dialog.querySelector("input[name=website]")!, { target: { value: "http://spam.example" } });
    await submitEmail();

    await screen.findByRole("status");
    expect(postedBody(fetchMock).website).toBe("http://spam.example");
  });

  it("shows the server's message and a Close button on success", async () => {
    stubFetch({ [URL]: { ok: true, message: "Check your inbox for a confirmation link." } });
    render(<SubscribeDialog />);
    await openDialog();
    await submitEmail();

    const status = await screen.findByRole("status");
    expect(status.textContent).toBe("Check your inbox for a confirmation link.");
    expect(screen.getByRole("button", { name: "Close" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Subscribe" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Email address" })).toBeNull();
  });

  it("resets the form after the success dialog is closed", async () => {
    stubFetch({ [URL]: { ok: true, message: "Done." } });
    render(<SubscribeDialog />);
    await openDialog();
    await submitEmail();
    await userEvent.click(await screen.findByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    await openDialog();
    expect(screen.getByRole("button", { name: "Subscribe" })).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows the server's error in an alert when the response is not ok", async () => {
    stubFetch({ [URL]: () => new Response(JSON.stringify({ ok: false, message: "That email address isn't valid." }), { status: 400 }) });
    render(<SubscribeDialog />);
    await openDialog();
    await submitEmail("reader@example.com");

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("That email address isn't valid.");
    // The form stays open so the reader can correct it and try again.
    expect(screen.getByRole("button", { name: "Subscribe" })).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("falls back to a generic error when the failure response has no message", async () => {
    stubFetch({ [URL]: () => new Response("Bad gateway", { status: 502 }) });
    render(<SubscribeDialog />);
    await openDialog();
    await submitEmail();

    expect((await screen.findByRole("alert")).textContent).toBe("Something went wrong on our side, so that didn't go through. Please try again in a few minutes.");
  });

  it("shows the server's own plain-language message when it sends one with a 500", async () => {
    const message = "Something went wrong on our side, so that didn't go through. Please try again in a few minutes, or email troy@troystaylor.com and I'll sort it out.";
    stubFetch({ [URL]: () => new Response(JSON.stringify({ ok: false, message }), { status: 500 }) });
    render(<SubscribeDialog />);
    await openDialog();
    await submitEmail();

    expect((await screen.findByRole("alert")).textContent).toBe(message);
  });

  it("says the service can't be reached when the request fails", async () => {
    stubFetch({
      [URL]: () => {
        throw new TypeError("Failed to fetch");
      },
    });
    render(<SubscribeDialog />);
    await openDialog();
    await submitEmail();

    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't reach the signup service. Check your connection");
  });
});
