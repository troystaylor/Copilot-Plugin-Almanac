/** MM/DD/YYYY for a YYYY-MM-DD date or an ISO timestamp. It uses the date as written, so time zones never shift it. */
export function usDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[2]}/${m[3]}/${m[1]}` : iso;
}

/** US date and 12-hour time for a timestamp, in the reader's time zone. */
export function usDateTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US");
}
