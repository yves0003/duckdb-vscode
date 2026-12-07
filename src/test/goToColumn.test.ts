/**
 * Tests for "Go to column" scrolling (src/webview/utils/goToColumn.ts).
 *
 * Run with: npx tsx --test src/test/goToColumn.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert";
import { columnScrollLeft } from "../webview/utils/goToColumn";

// A grid 1,000 px wide with 50 px of row numbers: 950 px left for columns.
const base = { stickyWidth: 50, viewportWidth: 1000, maxScroll: 10_000 };

describe("columnScrollLeft", () => {
  it("centers the column in the space right of the row numbers", () => {
    // Column at 3,050–3,200: centered means 400 px on each side.
    const left = columnScrollLeft({ ...base, columnLeft: 3050, columnWidth: 150 });
    assert.strictEqual(left, 3050 - 50 - 400);
  });

  it("aligns a column wider than the space on its left edge", () => {
    const left = columnScrollLeft({ ...base, columnLeft: 3050, columnWidth: 1200 });
    assert.strictEqual(left, 3000);
  });

  it("stays within the scrollable range", () => {
    assert.strictEqual(columnScrollLeft({ ...base, columnLeft: 100, columnWidth: 150 }), 0);
    assert.strictEqual(columnScrollLeft({ ...base, columnLeft: 9900, columnWidth: 150, maxScroll: 9050 }), 9050);
    assert.strictEqual(columnScrollLeft({ ...base, columnLeft: 500, columnWidth: 150, maxScroll: 0 }), 0);
  });

  it("uses only the part of the grid left visible by the columns panel", () => {
    // Panel over the right 400 px: 550 px left for columns.
    const left = columnScrollLeft({ ...base, viewportWidth: 600, columnLeft: 3050, columnWidth: 150 });
    assert.strictEqual(left, 3050 - 50 - 200);
  });
});
