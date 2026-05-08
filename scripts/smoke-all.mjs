#!/usr/bin/env node
// Smoke tests for all 7 calendar-mcp tools.
// Safe to run against live Calendar.app data:
//   - Read tools make no changes.
//   - Write tools create a clearly-labelled test event, verify it, then delete it.
//
// Usage: npm run build && node scripts/smoke-all.mjs

import { startClient, handshake } from "./_client.mjs";

const SMOKE_SUMMARY = "[SMOKE TEST] calendar-mcp — delete me";
const SMOKE_DESCRIPTION = "Created by smoke-all.mjs — safe to delete";

let passed = 0;
let failed = 0;
let createdUid = null;

function ok(label) {
  console.log(`  ✓ ${label}`);
  passed++;
}
function fail(label, detail) {
  console.error(`  ✗ ${label}`);
  if (detail) console.error(`    ${detail}`);
  failed++;
}

async function call(client, name, args) {
  const res = await client.send("tools/call", { name, arguments: args }, 30_000);
  if (res.error) throw new Error(`RPC error: ${JSON.stringify(res.error)}`);
  const text = res.result?.content?.[0]?.text ?? "";
  if (res.result?.isError) throw new Error(`Tool error: ${text}`);
  return JSON.parse(text);
}

const client = startClient();
let exitCode = 0;

try {
  await handshake(client, "smoke-all");

  // ── 0. cleanup leftovers from any previous run ───────────────────────────
  console.log("\n0. cleanup");
  try {
    const stale = await call(client, "search_events", { query: "[SMOKE TEST]", limit: 25 });
    const toDelete = stale.filter((e) => e.summary?.startsWith("[SMOKE TEST]"));
    if (toDelete.length === 0) {
      ok("no leftover smoke events found");
    } else {
      for (const e of toDelete) {
        await call(client, "delete_event", { uid: e.uid });
        ok(`deleted leftover: "${e.summary}" (${e.uid})`);
      }
    }
  } catch (e) {
    fail("cleanup", e.message);
    // non-fatal — continue with tests
  }

  // ── 1. list_calendars ────────────────────────────────────────────────────
  console.log("\n1. list_calendars");
  let calendars;
  try {
    calendars = await call(client, "list_calendars", {});
    if (!Array.isArray(calendars) || calendars.length === 0) throw new Error("empty array");
    ok(`returned ${calendars.length} calendar(s)`);
    ok(`first calendar: "${calendars[0].title}" (${calendars[0].store_name})`);
  } catch (e) {
    fail("list_calendars", e.message);
    exitCode = 1;
  }

  // pick a writable calendar for write tests
  const writableCal = calendars?.find((c) => c.title === "Calendar") ?? calendars?.[0];
  if (!writableCal) {
    fail("no calendar available for write tests — skipping write suite");
    exitCode = 1;
  }

  // ── 2. list_events ───────────────────────────────────────────────────────
  console.log("\n2. list_events");
  try {
    const now = new Date();
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 7);
    const events = await call(client, "list_events", {
      start: start.toISOString(),
      end: end.toISOString(),
      limit: 10,
    });
    if (!Array.isArray(events)) throw new Error("result is not an array");
    ok(`returned ${events.length} event(s) for the next 7 days`);
    if (events.length > 0) {
      ok(`first: "${events[0].summary}" at ${events[0].start_iso}`);
    }
  } catch (e) {
    fail("list_events", e.message);
    exitCode = 1;
  }

  // ── 3. search_events ────────────────────────────────────────────────────
  console.log("\n3. search_events");
  try {
    // Search for something generic that likely exists (Amtrak, meeting, etc.)
    const results = await call(client, "search_events", { query: "a", limit: 5 });
    if (!Array.isArray(results)) throw new Error("result is not an array");
    ok(`returned ${results.length} result(s) for query "a"`);
    if (results.length > 0) ok(`first match: "${results[0].summary}"`);
  } catch (e) {
    fail("search_events", e.message);
    exitCode = 1;
  }

  // ── 4. create_event ─────────────────────────────────────────────────────
  console.log("\n4. create_event");
  if (writableCal) {
    try {
      const start = new Date();
      start.setDate(start.getDate() + 1);
      start.setHours(9, 0, 0, 0);
      const end = new Date(start);
      end.setHours(9, 30, 0, 0);
      const result = await call(client, "create_event", {
        summary: SMOKE_SUMMARY,
        start: start.toISOString(),
        end: end.toISOString(),
        calendar: writableCal.title,
        description: SMOKE_DESCRIPTION,
        location: "Smoke Test Location",
      });
      createdUid = result.uid;
      if (!createdUid) throw new Error("no uid returned");
      ok(`created with uid: ${createdUid}`);
    } catch (e) {
      fail("create_event", e.message);
      exitCode = 1;
    }
  }

  // ── 5. get_event ────────────────────────────────────────────────────────
  console.log("\n5. get_event");
  if (createdUid) {
    try {
      // brief pause to let Calendar.app write to the DB
      await new Promise((r) => setTimeout(r, 1500));
      const result = await call(client, "get_event", { uuid: createdUid });
      if (!result?.event) throw new Error("no event in result");
      if (result.event.summary !== SMOKE_SUMMARY) {
        throw new Error(`summary mismatch: got "${result.event.summary}"`);
      }
      ok(`found event: "${result.event.summary}"`);
      ok(`location: "${result.event.location_title}"`);
    } catch (e) {
      fail("get_event", e.message);
      exitCode = 1;
    }
  } else {
    fail("get_event (skipped — no uid from create_event)");
    exitCode = 1;
  }

  // ── 6. update_event ─────────────────────────────────────────────────────
  console.log("\n6. update_event");
  if (createdUid) {
    try {
      const result = await call(client, "update_event", {
        uid: createdUid,
        summary: SMOKE_SUMMARY + " (updated)",
        description: SMOKE_DESCRIPTION + " — updated by smoke test",
      });
      if (!result?.updated) throw new Error("updated flag not set");
      ok("update reported success");

      // verify the change landed in the DB
      await new Promise((r) => setTimeout(r, 1500));
      const fetched = await call(client, "get_event", { uuid: createdUid });
      if (fetched?.event?.summary !== SMOKE_SUMMARY + " (updated)") {
        throw new Error(`summary not updated: got "${fetched?.event?.summary}"`);
      }
      ok(`confirmed updated summary in DB`);
    } catch (e) {
      fail("update_event", e.message);
      exitCode = 1;
    }
  } else {
    fail("update_event (skipped — no uid from create_event)");
    exitCode = 1;
  }

  // ── 7. delete_event ─────────────────────────────────────────────────────
  console.log("\n7. delete_event");
  if (createdUid) {
    try {
      const result = await call(client, "delete_event", { uid: createdUid });
      if (!result?.deleted) throw new Error("deleted flag not set");
      ok("delete reported success");

      // verify it's gone from the DB
      await new Promise((r) => setTimeout(r, 1500));
      try {
        await call(client, "get_event", { uuid: createdUid });
        fail("get_event after delete should have returned error, but succeeded");
        exitCode = 1;
      } catch {
        ok("confirmed event no longer found after delete");
      }
    } catch (e) {
      fail("delete_event", e.message);
      exitCode = 1;
    }
  } else {
    fail("delete_event (skipped — no uid from create_event)");
    exitCode = 1;
  }

} catch (e) {
  console.error("\nFatal:", e.message);
  exitCode = 1;
} finally {
  await client.close();

  console.log(`\n${"─".repeat(40)}`);
  console.log(`  passed: ${passed}   failed: ${failed}`);
  if (exitCode === 0) console.log("  All smoke tests passed ✓");
  else console.error("  Some tests failed ✗");

  process.exit(exitCode);
}
