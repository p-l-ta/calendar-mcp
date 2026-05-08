#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { register as registerListCalendars } from "./tools/list_calendars.js";
import { register as registerListEvents } from "./tools/list_events.js";
import { register as registerGetEvent } from "./tools/get_event.js";
import { register as registerSearchEvents } from "./tools/search_events.js";
import { register as registerCreateEvent } from "./tools/create_event.js";
import { register as registerUpdateEvent } from "./tools/update_event.js";
import { register as registerDeleteEvent } from "./tools/delete_event.js";

const server = new McpServer({
  name: "calendar-app-mcp",
  version: "1.0.0",
});

registerListCalendars(server);
registerListEvents(server);
registerGetEvent(server);
registerSearchEvents(server);
registerCreateEvent(server);
registerUpdateEvent(server);
registerDeleteEvent(server);

const transport = new StdioServerTransport();
await server.connect(transport);
