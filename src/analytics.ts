// Anonymous usage counts, sent to Azure Application Insights so popular plugins can be reported on.
// No cookies, no persistent ID, no IP address stored (Application Insights masks it), and nothing is sent when the
// browser sends Do Not Track or Global Privacy Control. A random per-tab session ID groups one visit's events and
// disappears when the tab closes. Described on the Privacy page.
import { ANALYTICS_ENABLED, ANALYTICS_ENDPOINT, ANALYTICS_KEY } from "./config";

const OPT_OUT_KEY = "almanac-no-analytics";

// Visiting any page with ?notrack=1 stops this browser from sending events, for the site owner's own use.
try {
  const flag = new URLSearchParams(window.location.search).get("notrack");
  if (flag === "1") localStorage.setItem(OPT_OUT_KEY, "1");
  if (flag === "0") localStorage.removeItem(OPT_OUT_KEY);
} catch {
  /* storage can be blocked; tracking then simply follows the other checks */
}

const nav = navigator as Navigator & { globalPrivacyControl?: boolean; doNotTrack?: string | null };

function allowed(): boolean {
  if (!ANALYTICS_ENABLED || !ANALYTICS_KEY) return false;
  if (["localhost", "127.0.0.1"].includes(window.location.hostname)) return false;
  if (nav.doNotTrack === "1" || nav.globalPrivacyControl === true) return false;
  if (nav.webdriver || /bot|crawl|spider|headless|lighthouse|preview|facebookexternalhit/i.test(nav.userAgent)) return false;
  try {
    return localStorage.getItem(OPT_OUT_KEY) !== "1";
  } catch {
    return true;
  }
}

let sessionId: string | null = null;
function session(): string {
  if (sessionId) return sessionId;
  try {
    sessionId = sessionStorage.getItem("almanac-session");
  } catch {
    sessionId = null;
  }
  if (!sessionId) {
    sessionId = crypto.randomUUID();
    try {
      sessionStorage.setItem("almanac-session", sessionId);
    } catch {
      /* the ID then lasts for this page load only */
    }
  }
  return sessionId;
}

/** Just the site a visitor came from (for example "www.google.com"), never the full address. */
function referrerHost(): string {
  try {
    const host = document.referrer ? new URL(document.referrer).hostname : "";
    return host === window.location.hostname ? "" : host;
  } catch {
    return "";
  }
}

export type AnalyticsProps = Record<string, string | number | boolean | undefined>;

/** Records one event. Never throws and never blocks the page. */
export function track(name: string, props: AnalyticsProps = {}): void {
  if (!allowed()) return;
  try {
    const properties: Record<string, string> = {};
    for (const [k, v] of Object.entries(props)) if (v !== undefined && v !== "") properties[k] = String(v).slice(0, 200);
    const body = JSON.stringify({
      name: `Microsoft.ApplicationInsights.${ANALYTICS_KEY.replace(/-/g, "")}.Event`,
      time: new Date().toISOString(),
      iKey: ANALYTICS_KEY,
      tags: { "ai.session.id": session(), "ai.operation.name": window.location.pathname },
      data: { baseType: "EventData", baseData: { ver: 2, name, properties } },
    });
    void fetch(ANALYTICS_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    /* analytics must never affect the site */
  }
}

export const trackReferrer = referrerHost;
