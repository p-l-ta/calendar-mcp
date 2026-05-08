import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { homedir } from "node:os";
import path from "node:path";

const execFileP = promisify(execFile);

/** Seconds between Unix epoch (1970-01-01) and CoreData epoch (2001-01-01). */
const COREDATA_OFFSET = 978307200;

export function locateCalendarDb(): string {
  return path.join(
    homedir(),
    "Library",
    "Group Containers",
    "group.com.apple.calendar",
    "Calendar.sqlitedb",
  );
}

/** Escape a SQL string literal value. */
function sqlEscape(value: string): string {
  return value.replace(/'/g, "''");
}

/**
 * Run a SELECT against Calendar.sqlitedb. Read-only, JSON output.
 * WAL mode allows clean concurrent reads while Calendar.app is running.
 */
export async function querySqlite<T = unknown>(dbPath: string, sql: string): Promise<T[]> {
  const { stdout, stderr } = await execFileP(
    "/usr/bin/sqlite3",
    ["-readonly", "-json", dbPath, sql],
    { maxBuffer: 50 * 1024 * 1024 },
  );
  if (stderr.trim()) {
    throw new Error(`sqlite3 error: ${stderr.trim()}`);
  }
  const trimmed = stdout.trim();
  if (!trimmed) return [];
  return JSON.parse(trimmed) as T[];
}

/** Convert an ISO date string to a CoreData timestamp (seconds since 2001-01-01 UTC). */
export function isoToCoreData(iso: string): number {
  return new Date(iso).getTime() / 1000 - COREDATA_OFFSET;
}

/** Convert a CoreData timestamp to an ISO 8601 string. */
export function coreDataToIso(coredata: number): string {
  return new Date((coredata + COREDATA_OFFSET) * 1000).toISOString();
}

// ---------------------------------------------------------------------------
// Shared result shapes
// ---------------------------------------------------------------------------

export interface CalendarRow {
  id: number;
  uuid: string;
  title: string;
  color: string | null;
  symbolic_color_name: string | null;
  type: string | null;
  display_order: number;
  store_id: number;
  store_name: string;
  store_type: number;
}

export interface EventRow {
  rowid: number;
  uuid: string;
  uid: string | null;
  summary: string | null;
  description: string | null;
  start_iso: string;
  end_iso: string;
  start_tz: string | null;
  end_tz: string | null;
  all_day: number;
  url: string | null;
  conference_url: string | null;
  has_attendees: number;
  has_recurrences: number;
  status: number;
  privacy_level: number;
  calendar_uuid: string;
  calendar_title: string;
  calendar_color: string | null;
  store_name: string;
  location_title: string | null;
  location_address: string | null;
}

export interface AttendeeRow {
  email: string | null;
  display_name: string | null;
  status: number;
  role: number;
  is_self: number;
}

// ---------------------------------------------------------------------------
// list_calendars
// ---------------------------------------------------------------------------

interface RawCalendar {
  id: number;
  uuid: string;
  title: string;
  color: string | null;
  symbolic_color_name: string | null;
  type: string | null;
  display_order: number;
  store_id: number;
  store_name: string;
  store_type: number;
}

export async function listCalendars(): Promise<CalendarRow[]> {
  const db = locateCalendarDb();
  const sql = `
    SELECT
      c.ROWID                  AS id,
      c.UUID                   AS uuid,
      c.title,
      c.color,
      c.symbolic_color_name,
      c.type,
      c.display_order,
      s.ROWID                  AS store_id,
      s.name                   AS store_name,
      s.type                   AS store_type
    FROM Calendar c
    JOIN Store s ON c.store_id = s.ROWID
    WHERE c.title IS NOT NULL
    ORDER BY c.display_order, c.title;
  `;
  return querySqlite<RawCalendar>(db, sql);
}

// ---------------------------------------------------------------------------
// list_events
// ---------------------------------------------------------------------------

export interface ListEventsOptions {
  start: string;
  end: string;
  calendarUuid?: string;
  limit: number;
}

interface RawOccurrence {
  rowid: number;
  uuid: string;
  uid: string | null;
  summary: string | null;
  description: string | null;
  start_coredata: number;
  end_coredata: number;
  start_tz: string | null;
  end_tz: string | null;
  all_day: number;
  url: string | null;
  conference_url: string | null;
  has_attendees: number;
  has_recurrences: number;
  status: number;
  privacy_level: number;
  calendar_uuid: string;
  calendar_title: string;
  calendar_color: string | null;
  store_name: string;
  location_title: string | null;
  location_address: string | null;
}

function rawToEventRow(r: RawOccurrence): EventRow {
  return {
    rowid: r.rowid,
    uuid: r.uuid,
    uid: r.uid,
    summary: r.summary,
    description: r.description,
    start_iso: coreDataToIso(r.start_coredata),
    end_iso: coreDataToIso(r.end_coredata),
    start_tz: r.start_tz,
    end_tz: r.end_tz,
    all_day: r.all_day,
    url: r.url,
    conference_url: r.conference_url,
    has_attendees: r.has_attendees,
    has_recurrences: r.has_recurrences,
    status: r.status,
    privacy_level: r.privacy_level,
    calendar_uuid: r.calendar_uuid,
    calendar_title: r.calendar_title,
    calendar_color: r.calendar_color,
    store_name: r.store_name,
    location_title: r.location_title,
    location_address: r.location_address,
  };
}

export async function listEvents(opts: ListEventsOptions): Promise<EventRow[]> {
  const db = locateCalendarDb();
  const startCd = isoToCoreData(opts.start);
  const endCd = isoToCoreData(opts.end);
  const calFilter = opts.calendarUuid
    ? `AND c.UUID = '${sqlEscape(opts.calendarUuid)}'`
    : "";

  // occurrence_date is always set and holds the actual occurrence time.
  // occurrence_start_date is only set when a specific instance has been manually
  // edited to a different time; otherwise it is NULL and occurrence_date is used.
  // occurrence_end_date follows the same pattern; when NULL, derive end from duration.
  // Rows where next_reminder_date IS NOT NULL are alarm-probe rows, not occurrences.
  const sql = `
    SELECT
      ci.ROWID                                                              AS rowid,
      ci.UUID                                                               AS uuid,
      ci.unique_identifier                                                  AS uid,
      ci.summary,
      ci.description,
      COALESCE(oc.occurrence_start_date, oc.occurrence_date)               AS start_coredata,
      COALESCE(oc.occurrence_end_date,
               oc.occurrence_date + ci.end_date - ci.start_date)           AS end_coredata,
      ci.start_tz,
      ci.end_tz,
      ci.all_day,
      ci.url,
      ci.conference_url,
      ci.has_attendees,
      ci.has_recurrences,
      ci.status,
      ci.privacy_level,
      c.UUID                                                                AS calendar_uuid,
      c.title                                                               AS calendar_title,
      c.color                                                               AS calendar_color,
      s.name                                                                AS store_name,
      l.title                                                               AS location_title,
      l.address                                                             AS location_address
    FROM OccurrenceCache oc
    JOIN CalendarItem ci ON oc.event_id = ci.ROWID
    JOIN Calendar c ON oc.calendar_id = c.ROWID
    JOIN Store s ON c.store_id = s.ROWID
    LEFT JOIN Location l ON ci.location_id = l.ROWID
    WHERE oc.occurrence_date >= ${startCd}
      AND oc.occurrence_date < ${endCd}
      AND ci.hidden = 0
      AND oc.next_reminder_date IS NULL
      ${calFilter}
    ORDER BY oc.occurrence_date
    LIMIT ${Math.max(1, Math.floor(opts.limit))};
  `;
  const rows = await querySqlite<RawOccurrence>(db, sql);
  return rows.map(rawToEventRow);
}

// ---------------------------------------------------------------------------
// get_event
// ---------------------------------------------------------------------------

export async function getEvent(uuid: string): Promise<{ event: EventRow; attendees: AttendeeRow[] } | null> {
  const db = locateCalendarDb();
  const escaped = sqlEscape(uuid);

  const eventSql = `
    SELECT
      ci.ROWID                       AS rowid,
      ci.UUID                        AS uuid,
      ci.unique_identifier           AS uid,
      ci.summary,
      ci.description,
      ci.start_date                  AS start_coredata,
      ci.end_date                    AS end_coredata,
      ci.start_tz,
      ci.end_tz,
      ci.all_day,
      ci.url,
      ci.conference_url,
      ci.has_attendees,
      ci.has_recurrences,
      ci.status,
      ci.privacy_level,
      c.UUID                         AS calendar_uuid,
      c.title                        AS calendar_title,
      c.color                        AS calendar_color,
      s.name                         AS store_name,
      l.title                        AS location_title,
      l.address                      AS location_address
    FROM CalendarItem ci
    JOIN Calendar c ON ci.calendar_id = c.ROWID
    JOIN Store s ON c.store_id = s.ROWID
    LEFT JOIN Location l ON ci.location_id = l.ROWID
    WHERE (ci.UUID = '${escaped}' OR ci.unique_identifier = '${escaped}')
      AND ci.hidden = 0

    LIMIT 1;
  `;
  const events = await querySqlite<RawOccurrence>(db, eventSql);
  if (events.length === 0) return null;
  const event = rawToEventRow(events[0]!);

  const attendeeSql = `
    SELECT
      p.email,
      i.display_name,
      p.status,
      p.role,
      p.is_self
    FROM Participant p
    LEFT JOIN Identity i ON p.identity_id = i.ROWID
    WHERE p.owner_id = ${event.rowid}
    ORDER BY p.is_self DESC, p.role, p.email;
  `;
  const attendees = await querySqlite<AttendeeRow>(db, attendeeSql);

  return { event, attendees };
}

// ---------------------------------------------------------------------------
// search_events
// ---------------------------------------------------------------------------

export interface SearchEventsOptions {
  query: string;
  start?: string;
  end?: string;
  calendarUuid?: string;
  limit: number;
}

export async function searchEvents(opts: SearchEventsOptions): Promise<EventRow[]> {
  const db = locateCalendarDb();
  const q = `'%${sqlEscape(opts.query)}%'`;
  const where: string[] = [
    "ci.hidden = 0",
    `(ci.summary LIKE ${q} OR ci.description LIKE ${q} OR l.title LIKE ${q} OR l.address LIKE ${q})`,
  ];

  if (opts.start) where.push(`ci.start_date >= ${isoToCoreData(opts.start)}`);
  if (opts.end) where.push(`ci.start_date < ${isoToCoreData(opts.end)}`);
  if (opts.calendarUuid) where.push(`c.UUID = '${sqlEscape(opts.calendarUuid)}'`);

  const sql = `
    SELECT
      ci.ROWID                       AS rowid,
      ci.UUID                        AS uuid,
      ci.unique_identifier           AS uid,
      ci.summary,
      ci.description,
      ci.start_date                  AS start_coredata,
      ci.end_date                    AS end_coredata,
      ci.start_tz,
      ci.end_tz,
      ci.all_day,
      ci.url,
      ci.conference_url,
      ci.has_attendees,
      ci.has_recurrences,
      ci.status,
      ci.privacy_level,
      c.UUID                         AS calendar_uuid,
      c.title                        AS calendar_title,
      c.color                        AS calendar_color,
      s.name                         AS store_name,
      l.title                        AS location_title,
      l.address                      AS location_address
    FROM CalendarItem ci
    JOIN Calendar c ON ci.calendar_id = c.ROWID
    JOIN Store s ON c.store_id = s.ROWID
    LEFT JOIN Location l ON ci.location_id = l.ROWID
    WHERE ${where.join(" AND ")}
    ORDER BY ci.start_date DESC
    LIMIT ${Math.max(1, Math.floor(opts.limit))};
  `;
  const rows = await querySqlite<RawOccurrence>(db, sql);
  return rows.map(rawToEventRow);
}
