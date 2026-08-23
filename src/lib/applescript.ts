import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

const execFileP = promisify(execFile);

export interface RunAppleScriptOptions {
  /** AppleScript body. Variables in `args` are bound as locals before this runs. */
  script: string;
  /** Named string arguments. Bound as `set <name> to item N of argv` so the script avoids any string interpolation. */
  args?: Record<string, string>;
  timeoutMs?: number;
}

/**
 * Write a full AppleScript to a temp file and run it via osascript.
 * String values are passed through `argv` rather than interpolated, so
 * quotes and newlines in user input cannot break out of the script.
 */
export async function runAppleScript(opts: RunAppleScriptOptions): Promise<string> {
  const { script, args = {}, timeoutMs = 30_000 } = opts;

  const argNames = Object.keys(args);
  const argValues = argNames.map((n) => args[n]!);

  const bindings = argNames
    .map((name, i) => `  set ${name} to item ${i + 1} of argv`)
    .join("\n");

  const wrapped = `on run argv\n${bindings}\n${script}\nend run\n`;

  const dir = await mkdtemp(path.join(tmpdir(), "calendar-mcp-"));
  const scriptPath = path.join(dir, "script.applescript");
  try {
    await writeFile(scriptPath, wrapped, "utf8");
    let stdout: string;
    try {
      ({ stdout } = await execFileP("osascript", [scriptPath, ...argValues], {
        timeout: timeoutMs,
        maxBuffer: 10 * 1024 * 1024,
      }));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/-1743\b/.test(msg) || msg.toLowerCase().includes("not authorized to send apple events")) {
        throw new Error(
          "Calendar.app AppleScript access is not authorized. " +
          "Grant Automation → Calendar permission to the app running your MCP host " +
          "(e.g. Claude Desktop) in System Settings → Privacy & Security → Automation, " +
          "then restart the MCP host.",
        );
      }
      throw err;
    }
    return stdout.trimEnd();
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Build AppleScript to set a date variable from year/month/day/hour/minute/second components.
 * Sets day to 1 before setting month to avoid overflow (e.g. Jan 31 → Feb would wrap to Mar 3).
 */
export function asDateConstruction(varName: string, yr: string, mo: string, dy: string, hr: string, mn: string, sc: string): string {
  return `
  set ${varName} to current date
  set year of ${varName} to (${yr} as integer)
  set day of ${varName} to 1
  set month of ${varName} to (${mo} as integer)
  set day of ${varName} to (${dy} as integer)
  set time of ${varName} to (${hr} as integer) * 3600 + (${mn} as integer) * 60 + (${sc} as integer)`;
}

/** Break an ISO datetime string into named AppleScript arg keys. */
export function isoToDateArgs(prefix: string, iso: string): Record<string, string> {
  const d = new Date(iso);
  return {
    [`${prefix}Year`]: String(d.getFullYear()),
    [`${prefix}Month`]: String(d.getMonth() + 1),
    [`${prefix}Day`]: String(d.getDate()),
    [`${prefix}Hour`]: String(d.getHours()),
    [`${prefix}Minute`]: String(d.getMinutes()),
    [`${prefix}Second`]: String(d.getSeconds()),
  };
}
