/**
 * Tests for the stats number formats (src/webview/utils/format.ts):
 * counts, chart axes, percentages and decimals in the display language.
 *
 * Run with: npx tsx --test src/test/format.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert";
import { formatCount, formatAxisNumber, formatPercent, formatDecimal } from "../webview/utils/format";

// Intl uses narrow no-break spaces in French; compare with plain spaces.
const plain = (s: string) => s.replace(/[  ]/g, " ");

describe("formatCount", () => {
  it("keeps small counts as they are", () => {
    assert.strictEqual(formatCount(950, "en"), "950");
    assert.strictEqual(formatCount(0, "fr"), "0");
  });

  it("shortens large counts in the display language", () => {
    assert.strictEqual(formatCount(1500, "en"), "1.5K");
    assert.strictEqual(formatCount(2_000_000, "en"), "2M");
    assert.strictEqual(plain(formatCount(1500, "fr")), "1,5 k");
  });
});

describe("formatAxisNumber", () => {
  it("keeps up to two decimals below 1000, compact above", () => {
    assert.strictEqual(formatAxisNumber(0.256, "en"), "0.26");
    assert.strictEqual(formatAxisNumber(0.25, "fr"), "0,25");
    assert.strictEqual(formatAxisNumber(1234.5, "en"), "1.2K");
    assert.strictEqual(formatAxisNumber(-1234.5, "en"), "-1.2K");
  });
});

describe("formatPercent", () => {
  it("follows the display language", () => {
    assert.strictEqual(formatPercent(0.57, 0, "en"), "57%");
    assert.strictEqual(plain(formatPercent(0.57, 0, "fr")), "57 %");
    assert.strictEqual(plain(formatPercent(0.015, 1, "fr")), "1,5 %");
    assert.strictEqual(formatPercent(0.015, 1, "en"), "1.5%");
  });

  it("does not show a small share as none", () => {
    assert.strictEqual(formatPercent(0.001, 0, "en"), "<1%");
    assert.strictEqual(formatPercent(0.0001, 1, "en"), "<0.1%");
    assert.strictEqual(formatPercent(0, 0, "en"), "0%");
  });

  it("shows 0 for a share that is not a number", () => {
    assert.strictEqual(formatPercent(NaN, 0, "en"), "0%");
  });
});

describe("formatDecimal", () => {
  it("keeps at most the given decimals, in the display language", () => {
    assert.strictEqual(formatDecimal(1234.5678, 2, "en"), "1,234.57");
    assert.strictEqual(plain(formatDecimal(1234.5678, 2, "fr")), "1 234,57");
    assert.strictEqual(formatDecimal(3, 2, "en"), "3");
    assert.strictEqual(formatDecimal(2.5, 0, "en"), "3");
  });
});
