import { describe, it, expect } from "vitest";
import { buildRRule } from "./create_event.js";

describe("buildRRule", () => {
  describe("frequency", () => {
    it("daily", () => expect(buildRRule({ frequency: "daily", interval: 1 })).toBe("FREQ=DAILY"));
    it("weekly", () => expect(buildRRule({ frequency: "weekly", interval: 1 })).toBe("FREQ=WEEKLY"));
    it("monthly", () => expect(buildRRule({ frequency: "monthly", interval: 1 })).toBe("FREQ=MONTHLY"));
    it("yearly", () => expect(buildRRule({ frequency: "yearly", interval: 1 })).toBe("FREQ=YEARLY"));
  });

  describe("interval", () => {
    it("omits INTERVAL when 1", () => {
      expect(buildRRule({ frequency: "daily", interval: 1 })).not.toContain("INTERVAL");
    });
    it("includes INTERVAL when > 1", () => {
      expect(buildRRule({ frequency: "weekly", interval: 2 })).toContain("INTERVAL=2");
    });
    it("every other day", () => {
      expect(buildRRule({ frequency: "daily", interval: 2 })).toBe("FREQ=DAILY;INTERVAL=2");
    });
  });

  describe("days_of_week (weekly)", () => {
    it("single day", () => {
      expect(buildRRule({ frequency: "weekly", interval: 1, days_of_week: ["MO"] })).toBe("FREQ=WEEKLY;BYDAY=MO");
    });
    it("MWF", () => {
      expect(buildRRule({ frequency: "weekly", interval: 1, days_of_week: ["MO", "WE", "FR"] })).toBe("FREQ=WEEKLY;BYDAY=MO,WE,FR");
    });
    it("weekdays", () => {
      expect(buildRRule({ frequency: "weekly", interval: 1, days_of_week: ["MO","TU","WE","TH","FR"] }))
        .toBe("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR");
    });
  });

  describe("week_of_month (monthly by position)", () => {
    it("first Monday", () => {
      expect(buildRRule({ frequency: "monthly", interval: 1, days_of_week: ["MO"], week_of_month: 1 }))
        .toBe("FREQ=MONTHLY;BYDAY=1MO");
    });
    it("last Friday", () => {
      expect(buildRRule({ frequency: "monthly", interval: 1, days_of_week: ["FR"], week_of_month: -1 }))
        .toBe("FREQ=MONTHLY;BYDAY=-1FR");
    });
    it("third Wednesday", () => {
      expect(buildRRule({ frequency: "monthly", interval: 1, days_of_week: ["WE"], week_of_month: 3 }))
        .toBe("FREQ=MONTHLY;BYDAY=3WE");
    });
    it("falls back to plain BYDAY when multiple days given alongside week_of_month", () => {
      // week_of_month only applies when exactly one day is specified
      const result = buildRRule({ frequency: "monthly", interval: 1, days_of_week: ["MO", "TU"], week_of_month: 1 });
      expect(result).toBe("FREQ=MONTHLY;BYDAY=MO,TU");
    });
  });

  describe("end conditions", () => {
    it("COUNT", () => {
      expect(buildRRule({ frequency: "weekly", interval: 1, count: 10 })).toBe("FREQ=WEEKLY;COUNT=10");
    });
    it("UNTIL produces UTC datetime", () => {
      const r = buildRRule({ frequency: "daily", interval: 1, end_date: "2025-12-31" });
      expect(r).toMatch(/UNTIL=\d{8}T\d{6}Z/);
      expect(r).toContain("UNTIL=");
    });
    it("end_date takes precedence over count when both provided", () => {
      const r = buildRRule({ frequency: "weekly", interval: 1, end_date: "2025-12-31", count: 5 });
      expect(r).toContain("UNTIL=");
      expect(r).not.toContain("COUNT=");
    });
    it("no end condition when neither provided", () => {
      const r = buildRRule({ frequency: "daily", interval: 1 });
      expect(r).not.toContain("UNTIL");
      expect(r).not.toContain("COUNT");
    });
  });

  describe("combined", () => {
    it("every 2 weeks on Mon/Thu, 8 times", () => {
      expect(buildRRule({ frequency: "weekly", interval: 2, days_of_week: ["MO","TH"], count: 8 }))
        .toBe("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;COUNT=8");
    });
    it("monthly on the first Monday until end of year", () => {
      const r = buildRRule({ frequency: "monthly", interval: 1, days_of_week: ["MO"], week_of_month: 1, end_date: "2025-12-31" });
      expect(r).toMatch(/^FREQ=MONTHLY;BYDAY=1MO;UNTIL=/);
    });
    it("annual event", () => {
      expect(buildRRule({ frequency: "yearly", interval: 1 })).toBe("FREQ=YEARLY");
    });
  });
});
