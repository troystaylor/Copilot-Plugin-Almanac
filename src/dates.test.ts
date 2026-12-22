import { describe, expect, it } from "vitest";
import { usDate, usDateTime } from "./dates";

describe("usDate", () => {
  it("formats a YYYY-MM-DD date as MM/DD/YYYY", () => {
    expect(usDate("2026-12-21")).toBe("12/21/2026");
  });

  it("uses the date as written in an ISO timestamp, whatever the time zone", () => {
    expect(usDate("2026-01-02T23:59:59-11:00")).toBe("01/02/2026");
    expect(usDate("2026-01-02T00:00:00Z")).toBe("01/02/2026");
  });

  it("returns input that is not a date unchanged", () => {
    expect(usDate("sometime")).toBe("sometime");
    expect(usDate("")).toBe("");
  });
});

describe("usDateTime", () => {
  it("formats a timestamp as a US date with a 12-hour time", () => {
    expect(usDateTime("2026-12-21T15:30:00")).toBe("12/21/2026, 3:30:00 PM");
  });
});
