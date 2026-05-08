import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { listEvents } from "../lib/calendar-db.js";

const schema = {
  start: z.string().describe(
    "ISO 8601 start of the window, e.g. '2026-05-01T00:00:00' or '2026-05-01'. Events whose occurrence starts on or after this time are included.",
  ),
  end: z.string().describe(
    "ISO 8601 end of the window (exclusive). Events whose occurrence starts before this time are included.",
  ),
  calendar_uuid: z.string().optional().describe(
    "Restrict results to a single calendar. Pass a UUID from list_calendars.",
  ),
  limit: z.number().int().min(1).max(500).default(50),
};

export function register(server: McpServer): void {
  server.tool(
    "list_events",
    "List calendar events within a date range. Queries the Calendar.app SQLite database via OccurrenceCache, which correctly expands recurring event instances rather than just listing master events. Returns events sorted by start time.",
    schema,
    { title: "List Events", readOnlyHint: true, destructiveHint: false },
    async ({ start, end, calendar_uuid, limit }) => {
      const events = await listEvents({
        start,
        end,
        limit,
        ...(calendar_uuid !== undefined && { calendarUuid: calendar_uuid }),
      });
      return {
        content: [{ type: "text", text: JSON.stringify(events, null, 2) }],
      };
    },
  );
}
