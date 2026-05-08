import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { isoToDateArgs, asDateConstruction } from "../lib/applescript.js";
import { findEventAndAct, EVENT_NOT_FOUND } from "../lib/find-event.js";

const schema = {
  uid: z.string().describe(
    "The iCal uid of the event to update (uid field from list_events, search_events, or get_event).",
  ),
  summary: z.string().optional().describe("New event title."),
  start: z.string().optional().describe("New ISO 8601 start datetime."),
  end: z.string().optional().describe("New ISO 8601 end datetime."),
  description: z.string().optional().describe("New event notes/body. Pass empty string to clear."),
  location: z.string().optional().describe("New location string. Pass empty string to clear."),
  url: z.string().optional().describe("New URL. Pass empty string to clear."),
};

export function register(server: McpServer): void {
  server.tool(
    "update_event",
    "Update properties of an existing Calendar.app event identified by its uid. Only provided fields are changed. Goes through AppleScript so changes sync to all connected accounts.",
    schema,
    { title: "Update Event", readOnlyHint: false, destructiveHint: false },
    async ({ uid, summary, start, end, description, location, url }) => {
      const extraArgs: Record<string, string> = {};
      const updateLines: string[] = [];

      if (summary !== undefined) {
        extraArgs["newSummary"] = summary;
        updateLines.push("set summary of foundEvent to newSummary");
      }
      if (description !== undefined) {
        extraArgs["newDescription"] = description;
        updateLines.push("set description of foundEvent to newDescription");
      }
      if (location !== undefined) {
        extraArgs["newLocation"] = location;
        updateLines.push("set location of foundEvent to newLocation");
      }
      if (url !== undefined) {
        extraArgs["newUrl"] = url;
        updateLines.push("set url of foundEvent to newUrl");
      }
      if (start !== undefined) {
        Object.assign(extraArgs, isoToDateArgs("start", start));
        updateLines.push(
          asDateConstruction("newStartDate", "startYear", "startMonth", "startDay", "startHour", "startMinute", "startSecond"),
          "set start date of foundEvent to newStartDate",
        );
      }
      if (end !== undefined) {
        Object.assign(extraArgs, isoToDateArgs("end", end));
        updateLines.push(
          asDateConstruction("newEndDate", "endYear", "endMonth", "endDay", "endHour", "endMinute", "endSecond"),
          "set end date of foundEvent to newEndDate",
        );
      }

      if (updateLines.length === 0) {
        return {
          content: [{ type: "text", text: "No fields to update were provided." }],
          isError: true,
        };
      }

      const actionScript = `
    ${updateLines.join("\n    ")}
    return "OK"
      `;

      const result = await findEventAndAct({ uid, actionScript, extraArgs });

      if (result === EVENT_NOT_FOUND) {
        return {
          content: [{ type: "text", text: `No event found with uid: ${uid}` }],
          isError: true,
        };
      }

      return {
        content: [{ type: "text", text: JSON.stringify({ updated: true, uid }, null, 2) }],
      };
    },
  );
}
