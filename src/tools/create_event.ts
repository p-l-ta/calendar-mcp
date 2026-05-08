import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { runAppleScript, isoToDateArgs, asDateConstruction } from "../lib/applescript.js";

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
};

export function register(server: McpServer): void {
  server.tool(
    "create_event",
    "Create a new event in Calendar.app. Goes through AppleScript so Calendar.app syncs the new event to all connected accounts. Returns the uid of the created event.",
    schema,
    { title: "Create Event", readOnlyHint: false, destructiveHint: false },
    async ({ summary, start, end, calendar, description, location, url, all_day }) => {
      const startArgs = isoToDateArgs("start", start);
      const endArgs = isoToDateArgs("end", end);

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
          ...startArgs,
          ...endArgs,
        },
        timeoutMs: 30_000,
      });

      if (result.startsWith("ERROR:")) {
        return { content: [{ type: "text", text: result }], isError: true };
      }

      return {
        content: [{ type: "text", text: JSON.stringify({ uid: result, summary, calendar }, null, 2) }],
      };
    },
  );
}
