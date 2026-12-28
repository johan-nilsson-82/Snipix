import { expect, test } from "bun:test";
import { dateTitle, groupByDate, zoomLevel } from "../src/core/dates";

const at = (y: number, m: number, d: number, h = 12) => ({
  created: new Date(y, m - 1, d, h).getTime(),
});

test("pictures are divided by local day, month and year", () => {
  const items = [
    at(2026, 12, 28, 23),
    at(2026, 12, 28, 0),
    at(2026, 12, 27, 23),
    at(2026, 11, 28),
    at(2025, 12, 28),
  ];
  const sizes = (level: "days" | "months" | "years") =>
    groupByDate(items, level).map((g) => g.items.length);
  expect(sizes("days")).toEqual([2, 1, 1, 1]);
  expect(sizes("months")).toEqual([3, 1, 1]);
  expect(sizes("years")).toEqual([4, 1]);
  expect(groupByDate([], "days")).toEqual([]);
});

test("titles name today and yesterday, also around a clock change", () => {
  const now = new Date(2026, 11, 28, 0, 5);
  const title = (y: number, m: number, d: number, level: "days" | "months" | "years" = "days") =>
    dateTitle(new Date(y, m - 1, d), level, now, "en-US");
  expect(title(2026, 12, 28)).toBe("Today");
  expect(title(2026, 12, 27)).toBe("Yesterday");
  expect(title(2026, 12, 26)).toBe("Saturday, December 26, 2026");
  expect(title(2026, 12, 29)).toBe("Tuesday, December 29, 2026");
  expect(title(2026, 12, 1, "months")).toBe("December 2026");
  expect(title(2026, 1, 1, "years")).toBe("2026");
  // Written "Idag" on a Mac.
  expect(dateTitle(new Date(2026, 11, 28), "days", now, "sv")).toMatch(/^I ?dag$/);
  for (const [y, m, d] of [
    [2026, 3, 29],
    [2026, 10, 25],
  ] as const) {
    const next = new Date(y, m - 1, d + 1, 8);
    expect(dateTitle(new Date(y, m - 1, d), "days", next, "en-US")).toBe("Yesterday");
  }
});

test("zooming stops at both ends", () => {
  expect(zoomLevel("days", 1)).toBe("days");
  expect(zoomLevel("days", -1)).toBe("months");
  expect(zoomLevel("months", -1)).toBe("years");
  expect(zoomLevel("years", -1)).toBe("years");
  expect(zoomLevel("years", 1)).toBe("months");
});
