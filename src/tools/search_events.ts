import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { searchEvents } from "../lib/calendar-db.js";

const schema = {
  query: z.string().describe(
    "Text to search for in event title, description, and location.",
  ),
  start: z.string().optional().describe(
    "ISO 8601 date — only events starting on or after this date.",
  ),
  end: z.string().optional().describe(
    "ISO 8601 date — only events starting before this date.",
  ),
  calendar_uuid: z.string().optional().describe(
    "Restrict results to a single calendar. Pass a UUID from list_calendars.",
  ),
  limit: z.number().int().min(1).max(100).default(25),
};

export function register(server: McpServer): void {
  server.tool(
    "search_events",
    "Search Calendar.app events by text across title, description, and location. Queries CalendarItem directly for fast full-text matching. For recurring events returns the master event; use list_events for occurrence-level detail.",
    schema,
    { title: "Search Events", readOnlyHint: true, destructiveHint: false },
    async ({ query, start, end, calendar_uuid, limit }) => {
      const events = await searchEvents({
        query,
        limit,
        ...(start !== undefined && { start }),
        ...(end !== undefined && { end }),
        ...(calendar_uuid !== undefined && { calendarUuid: calendar_uuid }),
      });
      return {
        content: [{ type: "text", text: JSON.stringify(events, null, 2) }],
      };
    },
  );
}
