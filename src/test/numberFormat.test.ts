/**
 * Tests for the grid's number display (fileViewer.numberFormat).
 *
 * Run with: npx tsx --test src/test/numberFormat.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert";
import { formatGridNumber, formatGridBigInt, isBigIntText } from "../webview/utils/numberFormat";

// French groups with a narrow no-break space; compare with plain spaces.
const plain = (s: string) => s.replace(/[  ]/g, " ");

describe("grouped numbers", () => {
  it("adds separators from 10,000 on, in the display language", () => {
    assert.strictEqual(plain(formatGridNumber(1234567.89, "grouped", "fr")), "1 234 567,89");
    assert.strictEqual(formatGridNumber(1234567.89, "grouped", "en"), "1,234,567.89");
    assert.strictEqual(formatGridNumber(1234567.89, "grouped", "pt-BR"), "1.234.567,89");
    assert.strictEqual(plain(formatGridNumber(-12345, "grouped", "fr")), "-12 345");
  });

  it("leaves 4-digit numbers such as years alone", () => {
    assert.strictEqual(formatGridNumber(2024, "grouped", "fr"), "2024");
    assert.strictEqual(formatGridNumber(9999.5, "grouped", "en"), "9999.5");
  });

  it("shows at most 6 decimals", () => {
    assert.strictEqual(formatGridNumber(0.1 + 0.2, "grouped", "en"), "0.3");
    assert.strictEqual(formatGridNumber(1.23456789, "grouped", "en"), "1.234568");
  });

  it("leaves NaN and infinities as JavaScript prints them", () => {
    assert.strictEqual(formatGridNumber(NaN, "grouped", "en"), "NaN");
    assert.strictEqual(formatGridNumber(Infinity, "grouped", "en"), "Infinity");
  });
});

describe("raw numbers", () => {
  it("shows numbers as stored, rounded to 6 decimals", () => {
    assert.strictEqual(formatGridNumber(1234567.89, "raw", "fr"), "1234567.89");
    assert.strictEqual(formatGridNumber(1.23456789, "raw"), "1.234568");
    assert.strictEqual(formatGridNumber(42, "raw"), "42");
  });
});

describe("big integers", () => {
  it("are recognized only in integer columns", () => {
    assert.strictEqual(isBigIntText("12345678901234567890", "HUGEINT"), true);
    assert.strictEqual(isBigIntText("-9223372036854775807", "BIGINT"), true);
    assert.strictEqual(isBigIntText("12345678901234567890", "VARCHAR"), false);
    assert.strictEqual(isBigIntText("12a", "BIGINT"), false);
    assert.strictEqual(isBigIntText("1", undefined), false);
  });

  it("keep every digit", () => {
    assert.strictEqual(formatGridBigInt("12345678901234567890", "grouped", "en"), "12,345,678,901,234,567,890");
    assert.strictEqual(formatGridBigInt("12345678901234567890", "raw", "en"), "12345678901234567890");
  });
});
