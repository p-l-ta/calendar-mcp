import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getEvent } from "../lib/calendar-db.js";

const schema = {
  uuid: z.string().describe(
    "The event UUID (or iCal unique_identifier) returned by list_events, search_events, or a prior get_event call.",
  ),
};

export function register(server: McpServer): void {
  server.tool(
    "get_event",
    "Get full details of a single Calendar.app event by UUID, including attendees and all metadata. The uuid field is returned by list_events and search_events.",
    schema,
    { title: "Get Event", readOnlyHint: true, destructiveHint: false },
    async ({ uuid }) => {
      const result = await getEvent(uuid);
      if (result === null) {
        return {
          content: [{ type: "text", text: `No event found with UUID: ${uuid}` }],
          isError: true,
        };
      }
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
      };
    },
  );
}
