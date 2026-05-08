import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { listCalendars } from "../lib/calendar-db.js";

export function register(server: McpServer): void {
  server.tool(
    "list_calendars",
    "List all Calendar.app calendars across all accounts, with name, UUID, color, and account info. UUIDs can be passed to list_events, search_events, and get_event to filter by calendar.",
    {},
    { title: "List Calendars", readOnlyHint: true, destructiveHint: false },
    async () => {
      const calendars = await listCalendars();
      return {
        content: [{ type: "text", text: JSON.stringify(calendars, null, 2) }],
      };
    },
  );
}

