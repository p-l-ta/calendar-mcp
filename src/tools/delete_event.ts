import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { findEventAndAct, EVENT_NOT_FOUND } from "../lib/find-event.js";

const schema = {
  uid: z.string().describe(
    "The iCal uid of the event to delete (uid field from list_events, search_events, or get_event).",
  ),
};

export function register(server: McpServer): void {
  server.tool(
    "delete_event",
    "Permanently delete a Calendar.app event identified by its uid. Goes through AppleScript so the deletion syncs to all connected accounts. This action cannot be undone.",
    schema,
    { title: "Delete Event", readOnlyHint: false, destructiveHint: true },
    async ({ uid }) => {
      const actionScript = `
    delete foundEvent
    return "OK"
      `;

      const result = await findEventAndAct({ uid, actionScript });

      if (result === EVENT_NOT_FOUND) {
        return {
          content: [{ type: "text", text: `No event found with uid: ${uid}` }],
          isError: true,
        };
      }

      return {
        content: [{ type: "text", text: JSON.stringify({ deleted: true, uid }, null, 2) }],
      };
    },
  );
}
