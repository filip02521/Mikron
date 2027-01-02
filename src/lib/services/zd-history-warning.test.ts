import { expect, test } from "vitest";
import { zdHistoryWarning } from "./zd-history-warning";

test("the same piece count in packs does not trigger a warning", () => {
  expect(zdHistoryWarning(60, 6 * 10, "2026-01-01")).toBeNull();
  expect(zdHistoryWarning(60, 21, "2026-01-01")).toBeNull();
  expect(zdHistoryWarning(60, 179, "2026-01-01")).toBeNull();
});

test("threefold differences in either direction use pieces", () => {
  expect(zdHistoryWarning(60, 20, "2026-01-01T10:00")).toBe("ostatnio na ZD było 60 szt. (2026-01-01), teraz 20 szt.");
  expect(zdHistoryWarning(60, 180, "2026-01-01")).toContain("180 szt.");
  expect(zdHistoryWarning(0, 6, "2026-01-01")).toBeNull();
});
