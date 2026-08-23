import { describe, it, expect, vi, beforeEach } from "vitest";
import { promisify } from "node:util";

const mocks = vi.hoisted(() => {
  const execFilePromise = vi.fn();
  const execFile = Object.assign(vi.fn(), {
    [Symbol.for("nodejs.util.promisify.custom")]: execFilePromise,
  });
  return { execFile, execFilePromise };
});

vi.mock("node:child_process", () => ({ execFile: mocks.execFile }));
vi.mock("node:os", () => ({ homedir: () => "/Users/test" }));

import {
  isoToCoreData,
  coreDataToIso,
  locateCalendarDb,
  querySqlite,
  listEvents,
  searchEvents,
} from "./calendar-db.js";

/** CoreData epoch offset (seconds from Unix to 2001-01-01 UTC). */
const CD_OFFSET = 978307200;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.execFilePromise.mockReset();
});

// ─── Epoch conversion ─────────────────────────────────────────────────────────

describe("isoToCoreData", () => {
  it("converts the CoreData epoch (2001-01-01T00:00:00Z) to 0", () => {
    expect(isoToCoreData("2001-01-01T00:00:00.000Z")).toBe(0);
  });

  it("converts a known date correctly", () => {
    // 2025-01-01T00:00:00Z = Unix 1735689600 → CoreData 1735689600 - 978307200
    expect(isoToCoreData("2025-01-01T00:00:00.000Z")).toBe(1735689600 - CD_OFFSET);
  });

  it("is the inverse of coreDataToIso (round-trip)", () => {
    const cd = 757382400; // some arbitrary CoreData value
    expect(isoToCoreData(coreDataToIso(cd))).toBeCloseTo(cd, 0);
  });
});

describe("coreDataToIso", () => {
  it("converts 0 to the CoreData epoch (2001-01-01)", () => {
    expect(coreDataToIso(0)).toBe("2001-01-01T00:00:00.000Z");
  });

  it("produces a valid ISO 8601 string", () => {
    const iso = coreDataToIso(757382400);
    expect(() => new Date(iso)).not.toThrow();
    expect(iso).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it("is the inverse of isoToCoreData (round-trip)", () => {
    const iso = "2025-06-15T12:00:00.000Z";
    expect(coreDataToIso(isoToCoreData(iso))).toBe(iso);
  });
});

// ─── locateCalendarDb ─────────────────────────────────────────────────────────

describe("locateCalendarDb", () => {
  it("points inside the group.com.apple.calendar container", () => {
    const p = locateCalendarDb();
    expect(p).toContain("group.com.apple.calendar");
    expect(p.endsWith("Calendar.sqlitedb")).toBe(true);
  });

  it("starts from homedir", () => {
    expect(locateCalendarDb().startsWith("/Users/test")).toBe(true);
  });
});

// ─── querySqlite ─────────────────────────────────────────────────────────────

describe("querySqlite", () => {
  it("parses JSON stdout into an array of rows", async () => {
    mocks.execFilePromise.mockResolvedValue({
      stdout: JSON.stringify([{ id: 1, title: "Work" }]),
      stderr: "",
    });
    const rows = await querySqlite("/fake/db", "SELECT 1");
    expect(rows).toEqual([{ id: 1, title: "Work" }]);
  });

  it("returns empty array for empty stdout", async () => {
    mocks.execFilePromise.mockResolvedValue({ stdout: "", stderr: "" });
    const rows = await querySqlite("/fake/db", "SELECT 1");
    expect(rows).toEqual([]);
  });

  it("returns empty array for whitespace-only stdout", async () => {
    mocks.execFilePromise.mockResolvedValue({ stdout: "   \n", stderr: "" });
    const rows = await querySqlite("/fake/db", "SELECT 1");
    expect(rows).toEqual([]);
  });

  it("throws when stderr is non-empty", async () => {
    mocks.execFilePromise.mockResolvedValue({
      stdout: "",
      stderr: "authorization denied",
    });
    await expect(querySqlite("/fake/db", "SELECT 1")).rejects.toThrow(
      "sqlite3 error: authorization denied",
    );
  });

  it("throws on stderr even if stdout is also present", async () => {
    mocks.execFilePromise.mockResolvedValue({
      stdout: "[]",
      stderr: "warning: something went wrong",
    });
    await expect(querySqlite("/fake/db", "SELECT 1")).rejects.toThrow("sqlite3 error");
  });

  it("passes -readonly and -json flags to sqlite3", async () => {
    mocks.execFilePromise.mockResolvedValue({ stdout: "[]", stderr: "" });
    await querySqlite("/fake/db.sqlite", "SELECT 1");
    const [, args] = mocks.execFilePromise.mock.calls[0];
    expect(args).toContain("-readonly");
    expect(args).toContain("-json");
    expect(args).toContain("/fake/db.sqlite");
  });
});

// ─── listEvents — SQL construction ───────────────────────────────────────────

describe("listEvents SQL construction", () => {
  beforeEach(() => {
    mocks.execFilePromise.mockResolvedValue({ stdout: "[]", stderr: "" });
  });

  it("uses occurrence_date for range filtering (not start_date)", async () => {
    await listEvents({ start: "2025-01-01T00:00:00Z", end: "2025-02-01T00:00:00Z", limit: 10 });
    const sql: string = mocks.execFilePromise.mock.calls[0][1][3];
    expect(sql).toContain("oc.occurrence_date >=");
    expect(sql).toContain("oc.occurrence_date <");
    expect(sql).not.toMatch(/WHERE.*ci\.start_date/);
  });

  it("filters out alarm-probe rows (next_reminder_date IS NULL)", async () => {
    await listEvents({ start: "2025-01-01T00:00:00Z", end: "2025-02-01T00:00:00Z", limit: 10 });
    const sql: string = mocks.execFilePromise.mock.calls[0][1][3];
    expect(sql).toContain("oc.next_reminder_date IS NULL");
  });

  it("filters hidden events", async () => {
    await listEvents({ start: "2025-01-01T00:00:00Z", end: "2025-02-01T00:00:00Z", limit: 10 });
    const sql: string = mocks.execFilePromise.mock.calls[0][1][3];
    expect(sql).toContain("ci.hidden = 0");
  });

  it("adds calendar UUID filter when provided", async () => {
    await listEvents({
      start: "2025-01-01T00:00:00Z",
      end: "2025-02-01T00:00:00Z",
      limit: 10,
      calendarUuid: "ABC-123",
    });
    const sql: string = mocks.execFilePromise.mock.calls[0][1][3];
    expect(sql).toContain("c.UUID = 'ABC-123'");
  });

  it("omits calendar UUID filter when not provided", async () => {
    await listEvents({ start: "2025-01-01T00:00:00Z", end: "2025-02-01T00:00:00Z", limit: 10 });
    const sql: string = mocks.execFilePromise.mock.calls[0][1][3];
    expect(sql).not.toContain("c.UUID =");
  });

  it("respects the limit parameter", async () => {
    await listEvents({ start: "2025-01-01T00:00:00Z", end: "2025-02-01T00:00:00Z", limit: 7 });
    const sql: string = mocks.execFilePromise.mock.calls[0][1][3];
    expect(sql).toContain("LIMIT 7");
  });

  it("uses COALESCE for occurrence_start_date / occurrence_date (recurring event handling)", async () => {
    await listEvents({ start: "2025-01-01T00:00:00Z", end: "2025-02-01T00:00:00Z", limit: 10 });
    const sql: string = mocks.execFilePromise.mock.calls[0][1][3];
    expect(sql).toContain("COALESCE(oc.occurrence_start_date, oc.occurrence_date)");
  });
});

// ─── searchEvents — SQL construction ─────────────────────────────────────────

describe("searchEvents SQL construction", () => {
  beforeEach(() => {
    mocks.execFilePromise.mockResolvedValue({ stdout: "[]", stderr: "" });
  });

  it("searches across summary, description, and location fields", async () => {
    await searchEvents({ query: "standup", limit: 10 });
    const sql: string = mocks.execFilePromise.mock.calls[0][1][3];
    expect(sql).toContain("ci.summary LIKE");
    expect(sql).toContain("ci.description LIKE");
    expect(sql).toContain("l.title LIKE");
  });

  it("escapes single quotes in the query to prevent SQL injection", async () => {
    await searchEvents({ query: "o'clock", limit: 10 });
    const sql: string = mocks.execFilePromise.mock.calls[0][1][3];
    expect(sql).toContain("o''clock");
    expect(sql).not.toContain("o'clock");
  });

  it("adds start filter when provided", async () => {
    await searchEvents({ query: "meeting", start: "2025-01-01T00:00:00Z", limit: 10 });
    const sql: string = mocks.execFilePromise.mock.calls[0][1][3];
    expect(sql).toContain("ci.start_date >=");
  });

  it("adds end filter when provided", async () => {
    await searchEvents({ query: "meeting", end: "2025-12-31T00:00:00Z", limit: 10 });
    const sql: string = mocks.execFilePromise.mock.calls[0][1][3];
    expect(sql).toContain("ci.start_date <");
  });

  it("omits date filters when not provided", async () => {
    await searchEvents({ query: "meeting", limit: 10 });
    const sql: string = mocks.execFilePromise.mock.calls[0][1][3];
    // The SELECT clause always uses ci.start_date; check the WHERE clause has no date filter
    expect(sql).not.toContain("ci.start_date >=");
    expect(sql).not.toContain("ci.start_date <");
  });

  it("adds calendar UUID filter when provided", async () => {
    await searchEvents({ query: "standup", calendarUuid: "CAL-UUID", limit: 10 });
    const sql: string = mocks.execFilePromise.mock.calls[0][1][3];
    expect(sql).toContain("c.UUID = 'CAL-UUID'");
  });

  it("always filters hidden events", async () => {
    await searchEvents({ query: "anything", limit: 10 });
    const sql: string = mocks.execFilePromise.mock.calls[0][1][3];
    expect(sql).toContain("ci.hidden = 0");
  });
});
