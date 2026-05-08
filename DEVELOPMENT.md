# calendar-mcp — Development & Publishing Guide

How the project is structured, how to develop locally, and the full pipeline from code change to appearing in Claude's connectors directory.

---

## Table of Contents

1. [Local development](#local-development)
2. [Project structure](#project-structure)
3. [GitHub setup](#github-setup)
4. [CI pipeline (GitHub Actions)](#ci-pipeline-github-actions)
5. [Release pipeline (GitHub Actions)](#release-pipeline-github-actions)
6. [npm publishing](#npm-publishing)
7. [Building the .mcpb extension bundle](#building-the-mcpb-extension-bundle)
8. [MCP registry (modelcontextprotocol.io)](#mcp-registry-modelcontextprotocolio)
9. [Anthropic connectors directory submission](#anthropic-connectors-directory-submission)
10. [How to cut a release](#how-to-cut-a-release)
11. [Gotchas & lessons learned](#gotchas--lessons-learned)

---

## Local development

```bash
npm install
npm run dev          # tsx watch — live-reloads src/server.ts
npm run typecheck    # tsc --noEmit, no output files
```

Interactive end-to-end testing via MCP Inspector:

```bash
npm run build
npx @modelcontextprotocol/inspector node dist/server.js
```

Smoke tests (requires Terminal.app to have Full Disk Access):

```bash
npm run build && npm run smoke
```

---

## Project structure

```
src/
  server.ts          # MCP server entry point, registers all tools
  tools/             # One file per tool
  lib/
    applescript.ts   # Runs AppleScript via temp files (never osascript -e)
    calendar-db.ts   # Queries Calendar.sqlitedb directly via sqlite3
    find-event.ts    # Locates an event by UID across all calendars for writes
scripts/
  _client.mjs        # Shared MCP stdio client for smoke tests
  build-mcpb.mjs     # Produces build/calendar-mcp.mcpb
  smoke-all.mjs      # End-to-end smoke tests for all 7 tools
manifest.json        # MCPB bundle manifest (manifest_version 0.3)
server.json          # MCP registry entry (modelcontextprotocol.io)
package.json         # npm package (@p-l-ta/calendar-mcp)
```

**Two distinct metadata files:**

| File | Purpose | Registry |
|---|---|---|
| `manifest.json` | Desktop extension bundle config | Anthropic directory |
| `server.json` | Server listing config | modelcontextprotocol.io |
| `package.json` | Node package config | npmjs.com |

These version numbers must be kept in sync manually (or via the release workflow).

---

## GitHub setup

The remote is `https://github.com/p-l-ta/calendar-mcp`. To push:

```bash
git add -p                          # stage changes selectively
git commit -m "your message"
git push origin main
```

To create a release (triggers the full publish pipeline):

```bash
gh release create v1.0.1 --title "v1.0.1" --notes "What changed"
```

---

## CI pipeline (GitHub Actions)

**File:** `.github/workflows/ci.yml`

Runs on every push to `main` and on pull requests. Uses `ubuntu-latest` (faster/cheaper than macOS — the macOS-specific code is only needed at build time, not test time).

Steps:
1. Checkout
2. Set up Node 24
3. `npm ci`
4. `npm test` (vitest)

No secrets required.

---

## Release pipeline (GitHub Actions)

**File:** `.github/workflows/release.yml`

Triggered when a GitHub Release is **published**. Runs on `macos-latest` because `npm run mcpb` uses `zip` and npm install, which need to produce a macOS-compatible bundle.

Steps:
1. Checkout + Node 24 setup
2. `npm ci`
3. `npm run build` — compiles TypeScript → `dist/`
4. `npm run mcpb` — bundles everything into `build/calendar-mcp.mcpb`
5. Upload `calendar-mcp.mcpb` as a release asset
6. `npm publish --access public --provenance` — publishes to npm
7. Download `mcp-publisher`, update `server.json` versions, publish to MCP registry

**Required permissions** (set in the workflow `permissions:` block):
- `contents: write` — to upload release assets
- `id-token: write` — for OIDC token exchange (npm provenance + mcp-publisher)

No static secrets stored in GitHub.

---

## npm publishing

### First publish (one-time manual step)

OIDC provenance can only be configured for a package that already exists on npm. The very first publish must be done manually:

```bash
npm login
npm publish --access public        # no --provenance on first publish
```

After that, configure OIDC trust on npmjs.com:
1. Go to npmjs.com → your profile → Access Tokens → Generate New Token → **Granular Access Token**
2. Set scope to `@p-l-ta/calendar-mcp` with **Read and write** access
3. Go to the package page → Settings → Publishing access → set to **"Require 2FA or automation tokens"**

Once configured, all subsequent publishes go through the release workflow with `--provenance` — no npm token stored in GitHub.

### What gets published

Controlled by the `files` field in `package.json`:

```json
"files": ["dist", "manifest.json"]
```

---

## Building the .mcpb extension bundle

**Script:** `scripts/build-mcpb.mjs`

An `.mcpb` file is a zip archive containing:

```
manifest.json
package.json          (devDependencies and scripts stripped)
dist/                 (compiled JS)
node_modules/         (production deps only)
```

Claude Desktop runs the extension in isolation — it won't run `npm install` first. The bundle must be self-contained.

```bash
npm run build    # must run first
npm run mcpb     # produces build/calendar-mcp.mcpb
```

---

## Architecture: reads vs. writes

**Read tools** (`list_calendars`, `list_events`, `search_events`, `get_event`) query Calendar's SQLite database at:

```
~/Library/Group Containers/group.com.apple.calendar/Calendar.sqlitedb
```

Key schema details:
- `OccurrenceCache` table: one row per event occurrence. Use `oc.occurrence_date` for filtering — `occurrence_start_date` is NULL for non-edited instances; `ci.start_date` on `CalendarItem` holds the *first* occurrence date for recurring events, not the current one.
- `next_reminder_date IS NULL` filters alarm-probe rows from `OccurrenceCache`.
- CoreData timestamps are seconds since 2001-01-01 UTC (Unix epoch offset: 978307200).

**Write tools** (`create_event`, `update_event`, `delete_event`) use AppleScript via `src/lib/applescript.ts`, which writes scripts to temp files and runs them via `osascript`. This keeps Calendar.app as the single source of truth and ensures changes sync to all connected accounts.

---

## MCP registry (modelcontextprotocol.io)

The [MCP registry](https://registry.modelcontextprotocol.io) is a community directory separate from Anthropic's directory.

### Publishing manually

```bash
# Login (JWT expires in ~5 minutes — do this immediately before publish)
mcp-publisher login github

# Publish
cd /path/to/calendar-mcp
mcp-publisher publish
```

The release workflow does this automatically after bumping `server.json` versions via `jq`.

**You cannot republish an existing version.** Always bump versions before a release.

---

## Anthropic connectors directory submission

**Submission form:** https://clau.de/desktop-extention-submission  
(Note: URL has a typo — "extention" — that is the real URL.)

### Hard requirements

- Publicly available on GitHub ✓
- MIT licensed ✓
- Built with Node.js ✓
- `manifest.json` has `author.url` pointing to GitHub profile ✓

### Pre-submission checklist

- [ ] `calendar-mcp.mcpb` attached to latest GitHub release
- [ ] All tools have `title`, `readOnlyHint`, and `destructiveHint` annotations in TypeScript source
- [ ] `manifest.json` has `manifest_version: "0.3"`, `author.url`, `privacy_policies`
- [ ] `LICENSE` file contains MIT license text
- [ ] Privacy Policy section exists in README at `https://github.com/p-l-ta/calendar-mcp#privacy-policy`
- [ ] Agreed to [MCP Directory Terms & Conditions](https://support.anthropic.com/en/articles/11697081-anthropic-mcp-directory-terms-and-conditions)

### 50-word description (for the form)

> Gives Claude full access to Calendar.app on macOS — list, search, create, update, and delete events across all configured accounts (iCloud, Google, Exchange). Read operations query Calendar's SQLite database directly for fast structured results, including correct recurring-event expansion. Writes go through AppleScript so Calendar.app stays the single source of truth.

---

## How to cut a release

1. **Bump versions** in two files:
   - `package.json` → `"version": "x.y.z"`
   - `manifest.json` → `"version": "x.y.z"`
   - `server.json` is updated automatically by the release workflow

2. **Commit and push:**
   ```bash
   git add package.json manifest.json
   git commit -m "chore: bump to vx.y.z"
   git push origin main
   ```

3. **Create the GitHub release:**
   ```bash
   gh release create vx.y.z --title "vx.y.z" --notes "What changed"
   ```

4. **Watch the pipeline** at `https://github.com/p-l-ta/calendar-mcp/actions`

5. **Verify:**
   ```bash
   npm show @p-l-ta/calendar-mcp version
   curl -s "https://registry.modelcontextprotocol.io/v0.1/servers/io.github.p-l-ta%2Fcalendar-mcp/versions/x.y.z"
   ```

---

## Gotchas & lessons learned

**`OccurrenceCache.occurrence_date` vs `ci.start_date`** — always use `oc.occurrence_date` for filtering recurring event occurrences. `ci.start_date` holds the *first* occurrence date for recurring events (e.g. a 2024 start for a series still running in 2026). Filtering on `ci.start_date` misses all instances after the first.

**`entity_type` filter** — do not filter by `entity_type`. The EKEntityType spec suggests `0` for events, but the actual value in Calendar.sqlitedb for all CalendarItem rows is `2`.

**AppleScript records are immutable** — you cannot add or modify keys in an AppleScript record after creation (error -10006). For `create_event`, create the event first with basic properties, then set optional fields (`description`, `location`, `url`) directly on the live event object.

**FDA belongs to the host app** — the MCP server inherits Full Disk Access from its parent process (Claude Desktop). Smoke tests run in Terminal, so Terminal.app needs FDA. Never tell users to grant FDA to the node binary.

**`querySqlite` must throw on stderr** — if sqlite3 emits an authorization-denied error to stderr, silently returning `[]` makes the tool appear to work while returning nothing. Throw on stderr so the error surfaces.

**`privacy_policies` is an array of strings** — the MCPB validator expects `["https://..."]`, not `[{ "url": "https://..." }]`.

**OIDC chicken-and-egg for npm** — OIDC trust can only be configured for packages that already exist on npm. The very first publish must be manual; after that, OIDC takes over.

**MCP registry JWT expires in ~5 minutes** — use `mcp-publisher login github-oidc` in CI; use `mcp-publisher login github` locally (opens browser flow).
