import { expect, it } from "vitest";
import { formatLatencyOrDash, formatMoney, formatPercentOrDash } from "./formatting";

it.each([
  [1, 243, "0.41%"],
  [1, 6, "16.67%"],
  [0, 243, "0.00%"],
  [243, 243, "100.0%"],
  [0, 0, "—"],
])("formats %s / %s consistently", (success, total, expected) => {
  expect(formatPercentOrDash(success / total * 100, total)).toBe(expected);
});

it.each([[0, "0.00"], [0.01, "0.01"], [0.0012, "0.0012"], [0.8376, "0.84"]])(
  "formats an amount of %s with display precision",
  (amount, expected) => expect(formatMoney(amount)).toBe(expected),
);

it("distinguishes missing latency from a measured zero", () => {
  expect(formatLatencyOrDash(0, 0)).toBe("—");
  expect(formatLatencyOrDash(0, 1)).toBe("0 ms");
});
