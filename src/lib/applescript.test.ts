import { describe, it, expect, vi, beforeEach } from "vitest";

// vi.hoisted runs before vi.mock, so these refs are safe to use in the factory below.
const mocks = vi.hoisted(() => {
  const execFilePromise = vi.fn();
  const execFile = Object.assign(vi.fn(), {
    // promisify() uses this symbol if present, bypassing the callback wrapper.
    [Symbol.for("nodejs.util.promisify.custom")]: execFilePromise,
  });
  return {
    execFile,
    execFilePromise,
    mkdtemp: vi.fn().mockResolvedValue("/tmp/fake-dir"),
    writeFile: vi.fn().mockResolvedValue(undefined),
    rm: vi.fn().mockResolvedValue(undefined),
  };
});

vi.mock("node:child_process", () => ({ execFile: mocks.execFile }));
vi.mock("node:fs/promises", () => ({
  mkdtemp: mocks.mkdtemp,
  writeFile: mocks.writeFile,
  rm: mocks.rm,
}));

import { runAppleScript, isoToDateArgs, asDateConstruction } from "./applescript.js";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.execFilePromise.mockReset();
  mocks.writeFile.mockResolvedValue(undefined);
  mocks.mkdtemp.mockResolvedValue("/tmp/fake-dir");
  mocks.rm.mockResolvedValue(undefined);
});

// ─── runAppleScript ────────────────────────────────────────────────────────────

describe("runAppleScript", () => {
  describe("success path", () => {
    it("returns trimmed stdout", async () => {
      mocks.execFilePromise.mockResolvedValue({ stdout: "hello world\n", stderr: "" });
      const result = await runAppleScript({ script: 'return "hello world"' });
      expect(result).toBe("hello world");
    });

    it("returns empty string for empty stdout", async () => {
      mocks.execFilePromise.mockResolvedValue({ stdout: "", stderr: "" });
      const result = await runAppleScript({ script: "" });
      expect(result).toBe("");
    });

    it("passes arg values as trailing CLI arguments after the script path", async () => {
      mocks.execFilePromise.mockResolvedValue({ stdout: "ok", stderr: "" });
      await runAppleScript({ script: "return x", args: { x: "hello", y: "world" } });
      const [, cliArgs] = mocks.execFilePromise.mock.calls[0];
      expect(cliArgs[cliArgs.length - 2]).toBe("hello");
      expect(cliArgs[cliArgs.length - 1]).toBe("world");
    });

    it("writes a script that binds arg names to argv positions", async () => {
      mocks.execFilePromise.mockResolvedValue({ stdout: "ok", stderr: "" });
      await runAppleScript({ script: "return myVar", args: { myVar: "test" } });
      const written = mocks.writeFile.mock.calls[0][1] as string;
      expect(written).toContain("set myVar to item 1 of argv");
    });

    it("respects custom timeoutMs", async () => {
      mocks.execFilePromise.mockResolvedValue({ stdout: "", stderr: "" });
      await runAppleScript({ script: "", timeoutMs: 5000 });
      const opts = mocks.execFilePromise.mock.calls[0][2];
      expect(opts.timeout).toBe(5000);
    });

    it("cleans up temp dir on success", async () => {
      mocks.execFilePromise.mockResolvedValue({ stdout: "ok", stderr: "" });
      await runAppleScript({ script: "" });
      expect(mocks.rm).toHaveBeenCalledWith("/tmp/fake-dir", { recursive: true, force: true });
    });

    it("cleans up temp dir on error", async () => {
      mocks.execFilePromise.mockRejectedValue(new Error("boom"));
      await expect(runAppleScript({ script: "" })).rejects.toThrow();
      expect(mocks.rm).toHaveBeenCalledWith("/tmp/fake-dir", { recursive: true, force: true });
    });
  });

  describe("AppleScript authorization errors", () => {
    it("surfaces a clear permission message on error -1743", async () => {
      mocks.execFilePromise.mockRejectedValue(
        new Error("osascript: OpenScripting.framework - error -1743"),
      );
      await expect(runAppleScript({ script: "" })).rejects.toThrow(
        "System Settings → Privacy & Security → Automation",
      );
    });

    it("surfaces a clear permission message on 'not authorized to send apple events'", async () => {
      mocks.execFilePromise.mockRejectedValue(
        new Error("Not authorized to send Apple events to Calendar."),
      );
      await expect(runAppleScript({ script: "" })).rejects.toThrow(
        "System Settings → Privacy & Security → Automation",
      );
    });

    it("permission message is case-insensitive for 'not authorized'", async () => {
      mocks.execFilePromise.mockRejectedValue(
        new Error("NOT AUTHORIZED TO SEND APPLE EVENTS to Calendar."),
      );
      await expect(runAppleScript({ script: "" })).rejects.toThrow(
        "Automation → Calendar permission",
      );
    });

    it("permission message names the MCP host restart step", async () => {
      mocks.execFilePromise.mockRejectedValue(new Error("error -1743"));
      await expect(runAppleScript({ script: "" })).rejects.toThrow("restart the MCP host");
    });

    it("does not wrap non-authorization -1743-like strings as permission errors", async () => {
      mocks.execFilePromise.mockRejectedValue(new Error("value -17430 out of range"));
      const err = await runAppleScript({ script: "" }).catch((e: Error) => e);
      expect((err as Error).message).not.toContain("System Settings");
    });
  });

  describe("unrelated errors pass through unchanged", () => {
    it("re-throws error -1728 (element not found) as-is", async () => {
      mocks.execFilePromise.mockRejectedValue(
        new Error("osascript: error -1728 (element not found)"),
      );
      await expect(runAppleScript({ script: "" })).rejects.toThrow("element not found");
    });

    it("re-throws timeout errors as-is", async () => {
      mocks.execFilePromise.mockRejectedValue(new Error("Command timed out after 30000ms"));
      await expect(runAppleScript({ script: "" })).rejects.toThrow("timed out");
    });

    it("re-throws non-Error rejections stringified", async () => {
      mocks.execFilePromise.mockRejectedValue("some string error");
      await expect(runAppleScript({ script: "" })).rejects.toThrow("some string error");
    });
  });
});

// ─── isoToDateArgs ─────────────────────────────────────────────────────────────

describe("isoToDateArgs", () => {
  it("splits an ISO datetime into six named components", () => {
    const args = isoToDateArgs("start", "2025-03-15T09:30:45");
    expect(Object.keys(args)).toHaveLength(6);
    expect(args).toMatchObject({
      startYear: "2025",
      startMonth: "3",
      startDay: "15",
      startHour: "9",
      startMinute: "30",
      startSecond: "45",
    });
  });

  it("uses the given prefix for all keys", () => {
    const args = isoToDateArgs("end", "2025-12-31T23:59:59");
    expect(Object.keys(args).every((k) => k.startsWith("end"))).toBe(true);
  });

  it("handles midnight correctly (all time components zero)", () => {
    const args = isoToDateArgs("ev", "2025-01-01T00:00:00");
    expect(args.evHour).toBe("0");
    expect(args.evMinute).toBe("0");
    expect(args.evSecond).toBe("0");
  });

  it("produces string values for all components", () => {
    const args = isoToDateArgs("x", "2025-06-15T12:00:00");
    for (const v of Object.values(args)) {
      expect(typeof v).toBe("string");
    }
  });
});

// ─── asDateConstruction ────────────────────────────────────────────────────────

describe("asDateConstruction", () => {
  it("sets day to 1 before setting month (prevents month-overflow wrapping)", () => {
    const script = asDateConstruction("d", "yr", "mo", "dy", "hr", "mn", "sc");
    const dayReset = script.indexOf("set day of d to 1");
    const monthSet = script.indexOf("set month of d to");
    expect(dayReset).toBeGreaterThan(-1);
    expect(dayReset).toBeLessThan(monthSet);
  });

  it("includes assignments for all six date/time components", () => {
    const script = asDateConstruction("myDate", "yr", "mo", "dy", "hr", "mn", "sc");
    expect(script).toContain("set year of myDate");
    expect(script).toContain("set month of myDate");
    expect(script).toContain("set day of myDate to (dy as integer)");
    expect(script).toContain("set time of myDate");
  });

  it("uses the provided variable name consistently", () => {
    const script = asDateConstruction("eventStart", "yr", "mo", "dy", "hr", "mn", "sc");
    const count = (script.match(/eventStart/g) ?? []).length;
    expect(count).toBeGreaterThanOrEqual(5);
  });

  it("casts all arg references to integer", () => {
    const script = asDateConstruction("d", "yr", "mo", "dy", "hr", "mn", "sc");
    expect(script).toContain("yr as integer");
    expect(script).toContain("mo as integer");
    expect(script).toContain("dy as integer");
  });
});
