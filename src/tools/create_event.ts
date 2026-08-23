import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { runAppleScript, isoToDateArgs, asDateConstruction } from "../lib/applescript.js";

const DAY = z.enum(["MO", "TU", "WE", "TH", "FR", "SA", "SU"]);

const recurrenceSchema = z.object({
  frequency: z.enum(["daily", "weekly", "monthly", "yearly"]).describe(
    "How often the event repeats.",
  ),
  interval: z.number().int().min(1).default(1).describe(
    "Repeat every N frequency units. Default 1 (e.g. interval 2 with frequency 'weekly' = every other week).",
  ),
  days_of_week: z.array(DAY).optional().describe(
    "For weekly: which days to repeat on (e.g. ['MO','WE','FR'] for MWF). " +
    "For monthly with week_of_month: the single day of the week (e.g. ['MO'] for 'first Monday').",
  ),
  week_of_month: z.number().int().min(-1).max(5).optional().describe(
    "For monthly recurrence by position: 1=first, 2=second, 3=third, 4=fourth, -1=last. " +
    "Requires exactly one entry in days_of_week (e.g. week_of_month=1, days_of_week=['MO'] = first Monday of each month).",
  ),
  end_date: z.string().optional().describe(
    "Stop recurring on or before this date (ISO 8601). Mutually exclusive with count.",
  ),
  count: z.number().int().min(1).optional().describe(
    "Stop after this many total occurrences (including the first). Mutually exclusive with end_date.",
  ),
}).describe("Recurrence rule. Omit for a one-time event.");

type RecurrenceInput = z.infer<typeof recurrenceSchema>;

export function buildRRule(r: RecurrenceInput): string {
  const parts: string[] = [`FREQ=${r.frequency.toUpperCase()}`];

  if (r.interval > 1) parts.push(`INTERVAL=${r.interval}`);

  if (r.days_of_week?.length) {
    if (r.week_of_month !== undefined && r.days_of_week.length === 1) {
      parts.push(`BYDAY=${r.week_of_month}${r.days_of_week[0]}`);
    } else {
      parts.push(`BYDAY=${r.days_of_week.join(",")}`);
    }
  }

  if (r.end_date) {
    // RRULE UNTIL must be in UTC: YYYYMMDDTHHMMSSZ
    const until = new Date(r.end_date).toISOString().replace(/[-:.]/g, "").slice(0, 15) + "Z";
    parts.push(`UNTIL=${until}`);
  } else if (r.count) {
    parts.push(`COUNT=${r.count}`);
  }

  return parts.join(";");
}

const schema = {
  summary: z.string().describe("Event title."),
  start: z.string().describe("ISO 8601 start datetime, e.g. '2026-05-10T09:00:00'."),
  end: z.string().describe("ISO 8601 end datetime, e.g. '2026-05-10T10:00:00'."),
  calendar: z.string().describe(
    "Name of the target calendar (e.g. 'Calendar', 'Work'). Must match an existing calendar name exactly.",
  ),
  description: z.string().optional().describe("Event notes/body."),
  location: z.string().optional().describe("Location string."),
  url: z.string().optional().describe("URL to attach to the event."),
  all_day: z.boolean().default(false).describe(
    "True for an all-day event. When true, start/end times are ignored — only the dates are used.",
  ),
  recurrence: recurrenceSchema.optional(),
};

export function register(server: McpServer): void {
  server.tool(
    "create_event",
    "Create a new event in Calendar.app. Goes through AppleScript so Calendar.app syncs the new event to all connected accounts. Returns the uid of the created event. Supports recurring events via the recurrence field.",
    schema,
    { title: "Create Event", readOnlyHint: false, destructiveHint: false },
    async ({ summary, start, end, calendar, description, location, url, all_day, recurrence }) => {
      const startArgs = isoToDateArgs("start", start);
      const endArgs = isoToDateArgs("end", end);
      const rrule = recurrence ? buildRRule(recurrence) : "";

      const script = `
  tell application "Calendar"
    set targetCal to missing value
    repeat with c in every calendar
      if name of c = theCalendar then
        set targetCal to c
        exit repeat
      end if
    end repeat
    if targetCal is missing value then
      return "ERROR: Calendar not found: " & theCalendar
    end if
    ${asDateConstruction("startDate", "startYear", "startMonth", "startDay", "startHour", "startMinute", "startSecond")}
    ${asDateConstruction("endDate", "endYear", "endMonth", "endDay", "endHour", "endMinute", "endSecond")}
    set newEvent to make new event at end of events of targetCal with properties {summary:theSummary, start date:startDate, end date:endDate, allday event:${all_day}}
    if theDescription is not "" then
      set description of newEvent to theDescription
    end if
    if theLocation is not "" then
      set location of newEvent to theLocation
    end if
    if theUrl is not "" then
      set url of newEvent to theUrl
    end if
    if theRRule is not "" then
      set recurrence of newEvent to theRRule
    end if
    return uid of newEvent
  end tell
      `;

      const result = await runAppleScript({
        script,
        args: {
          theSummary: summary,
          theCalendar: calendar,
          theDescription: description ?? "",
          theLocation: location ?? "",
          theUrl: url ?? "",
          theRRule: rrule,
          ...startArgs,
          ...endArgs,
        },
        timeoutMs: 30_000,
      });

      if (result.startsWith("ERROR:")) {
        return { content: [{ type: "text", text: result }], isError: true };
      }

      return {
        content: [{ type: "text", text: JSON.stringify({ uid: result, summary, calendar, recurrence: rrule || null }, null, 2) }],
      };
    },
  );
}
