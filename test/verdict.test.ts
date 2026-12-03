import { describe, expect, it } from "vitest";
import { judge, MAX_AGE_MS, type Reading } from "../src/verdict.ts";

const now = Date.parse("2026-12-03T17:00:00Z");
const at = new Date(now - 10_000).toISOString();
const reading = (source: string, price: number, when = at): Reading => ({ source, price, at: when });

describe("judge", () => {
  it("verifies two sources that agree, and pays both", () => {
    const v = judge([reading("saucerswap", 0.05065), reading("coingecko", 0.05063)], now);
    expect(v.verdict).toBe("verified");
    expect(v.price).toBeCloseTo(0.05064, 6);
    expect(v.spread).toBeCloseTo(0.00002 / 0.05064, 9);
    expect(v.agreeing).toEqual(["saucerswap", "coingecko"]);
  });

  it("does not verify two sources more than the tolerance apart", () => {
    const v = judge([reading("saucerswap", 0.0520), reading("coingecko", 0.0500)], now);
    expect(v.verdict).toBe("unverified");
    expect(v.agreeing).toEqual([]);
  });

  it("leaves out an outlier when two of three agree", () => {
    const v = judge([reading("a", 0.0506), reading("b", 0.0507), reading("c", 0.0600)], now);
    expect(v.verdict).toBe("verified");
    expect(v.price).toBe(0.0507);
    expect(v.agreeing).toEqual(["a", "b"]);
  });

  it("does not count stale or failed readings", () => {
    const stale = new Date(now - MAX_AGE_MS - 1).toISOString();
    const v = judge([reading("a", 0.0506), reading("b", 0.0506, stale), { source: "c", error: "HTTP 429" }], now);
    expect(v.verdict).toBe("unverified");
    expect(v.price).toBe(0.0506);
    expect(v.spread).toBeNull();
    expect(v.agreeing).toEqual(["a"]);
  });

  it("returns no price when nothing is usable", () => {
    expect(judge([{ source: "a", error: "down" }], now)).toEqual({
      verdict: "unverified",
      price: null,
      spread: null,
      agreeing: [],
    });
  });
});
