/** MM/DD/YYYY for a YYYY-MM-DD date or an ISO timestamp. It uses the date as written, so time zones never shift it. */
export function usDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  return m ? `${m[2]}/${m[3]}/${m[1]}` : String(iso ?? "");
}

/** US date and time for a timestamp, in Eastern time, for the email and the static pages. */
export function usDateTime(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso ?? "") : `${d.toLocaleString("en-US", { timeZone: "America/New_York" })} ET`;
}
