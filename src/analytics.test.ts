import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ANALYTICS_ENDPOINT, ANALYTICS_KEY } from "./config";

const REAL_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface Env {
  hostname?: string;
  search?: string;
  userAgent?: string;
  doNotTrack?: string | null;
  globalPrivacyControl?: boolean;
}

let fetchMock: ReturnType<typeof vi.fn>;

/** Loads a fresh copy of analytics.ts (it reads the opt-out flag when first imported) in the given browser state. */
async function load(env: Env = {}) {
  vi.resetModules();
  vi.stubGlobal("location", { hostname: env.hostname ?? "pluginalmanac.com", pathname: "/plugins/demo/", search: env.search ?? "" });
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(env.userAgent ?? REAL_UA);
  Object.defineProperty(navigator, "doNotTrack", { configurable: true, value: env.doNotTrack ?? null });
  Object.defineProperty(navigator, "globalPrivacyControl", { configurable: true, value: env.globalPrivacyControl });
  return import("./analytics");
}

const sentBodies = () => fetchMock.mock.calls.map((c) => JSON.parse((c[1] as RequestInit).body as string));

beforeEach(() => {
  fetchMock = vi.fn(() => Promise.resolve(new Response(null, { status: 204 })));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  delete (navigator as { doNotTrack?: unknown }).doNotTrack;
  delete (navigator as { globalPrivacyControl?: unknown }).globalPrivacyControl;
});

describe("track: when nothing is sent", () => {
  it("does not send on localhost", async () => {
    const { track } = await load({ hostname: "localhost" });
    track("home_view");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not send on 127.0.0.1", async () => {
    const { track } = await load({ hostname: "127.0.0.1" });
    track("home_view");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not send when Do Not Track is on", async () => {
    const { track } = await load({ doNotTrack: "1" });
    track("home_view");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not send when Global Privacy Control is on", async () => {
    const { track } = await load({ globalPrivacyControl: true });
    track("home_view");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ["an old Android WebView", "Mozilla/5.0 (Linux; Android 6.0; Nexus 5) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36"],
    ["a crawler", "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"],
  ])("does not send for %s", async (_label, userAgent) => {
    const { track } = await load({ userAgent });
    track("home_view");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not send after the owner visited with ?notrack=1, even on later visits", async () => {
    const first = await load({ search: "?notrack=1" });
    first.track("home_view");
    expect(localStorage.getItem("almanac-no-analytics")).toBe("1");

    const later = await load();
    later.track("home_view");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends again after ?notrack=0 clears the opt-out", async () => {
    localStorage.setItem("almanac-no-analytics", "1");
    const { track } = await load({ search: "?notrack=0" });
    track("home_view");
    expect(localStorage.getItem("almanac-no-analytics")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("track: when allowed", () => {
  it("posts one event to the analytics endpoint", async () => {
    const { track } = await load();
    track("plugin_view", { slug: "demo", removed: false, results: 3, skipped: undefined, empty: "" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(ANALYTICS_ENDPOINT);
    expect(init.method).toBe("POST");
    expect(init.keepalive).toBe(true);

    const [body] = sentBodies();
    expect(body.iKey).toBe(ANALYTICS_KEY);
    expect(body.data.baseType).toBe("EventData");
    expect(body.data.baseData.name).toBe("plugin_view");
    expect(body.tags["ai.operation.name"]).toBe("/plugins/demo/");
    // Values become strings; undefined and empty values are dropped.
    expect(body.data.baseData.properties).toEqual({ slug: "demo", removed: "false", results: "3" });
  });

  it("clips property values to 200 characters", async () => {
    const { track } = await load();
    track("search", { term: "x".repeat(500) });
    expect(sentBodies()[0].data.baseData.properties.term).toHaveLength(200);
  });

  it("reuses one random session ID across calls and never stores it", async () => {
    const { track } = await load();
    track("a");
    track("b");
    const [first, second] = sentBodies();
    expect(first.tags["ai.session.id"]).toMatch(UUID);
    expect(second.tags["ai.session.id"]).toBe(first.tags["ai.session.id"]);

    const stored = [sessionStorage, localStorage].flatMap((s) => Object.keys(s).map((k) => `${k}=${s.getItem(k)}`));
    expect(stored.join("\n")).not.toContain(first.tags["ai.session.id"]);
    expect(sessionStorage.length).toBe(0);
  });

  it("starts a new session ID on a new page load", async () => {
    const one = await load();
    one.track("a");
    const two = await load();
    two.track("a");
    const [a, b] = sentBodies();
    expect(a.tags["ai.session.id"]).not.toBe(b.tags["ai.session.id"]);
  });

  it("never throws when the request fails", async () => {
    fetchMock.mockImplementation(() => Promise.reject(new Error("offline")));
    const { track } = await load();
    expect(() => track("home_view")).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("never throws when fetch itself throws", async () => {
    fetchMock.mockImplementation(() => {
      throw new Error("blocked");
    });
    const { track } = await load();
    expect(() => track("home_view")).not.toThrow();
  });
});

describe("trackReferrer", () => {
  it("returns only the host of the referring site, and nothing for the site itself", async () => {
    const { trackReferrer } = await load();
    vi.spyOn(document, "referrer", "get").mockReturnValue("https://www.google.com/search?q=secret");
    expect(trackReferrer()).toBe("www.google.com");
    vi.spyOn(document, "referrer", "get").mockReturnValue("https://pluginalmanac.com/plugins/x/");
    expect(trackReferrer()).toBe("");
  });
});
