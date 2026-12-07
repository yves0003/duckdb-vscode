/**
 * Tests for the grid's column display order (drag a header or a Columns
 * panel row).
 *
 * Run with: npx tsx --test src/test/columnOrder.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert";
import { applyColumnOrder, moveInOrder, setColumnsHidden } from "../webview/utils/columnOrder";

describe("moveInOrder", () => {
  const cols = ["a", "b", "c", "d"];

  it("moves a column before or after another", () => {
    assert.deepStrictEqual(moveInOrder(cols, "d", "a", "before"), ["d", "a", "b", "c"]);
    assert.deepStrictEqual(moveInOrder(cols, "a", "c", "after"), ["b", "c", "a", "d"]);
    assert.deepStrictEqual(moveInOrder(cols, "a", "d", "after"), ["b", "c", "d", "a"]);
  });

  it("returns null when nothing changes", () => {
    assert.strictEqual(moveInOrder(cols, "b", "b", "before"), null);
    assert.strictEqual(moveInOrder(cols, "a", "b", "before"), null);
    assert.strictEqual(moveInOrder(cols, "b", "a", "after"), null);
    assert.strictEqual(moveInOrder(cols, "x", "a", "before"), null);
    assert.strictEqual(moveInOrder(cols, "a", "x", "before"), null);
  });
});

describe("applyColumnOrder", () => {
  it("keeps the source order when nothing was moved", () => {
    const source = ["a", "b"];
    assert.strictEqual(applyColumnOrder(source, null), source);
  });

  it("follows the user's order, drops removed columns and appends new ones", () => {
    assert.deepStrictEqual(
      applyColumnOrder(["a", "b", "c", "e"], ["c", "d", "a", "b"]),
      ["c", "a", "b", "e"]
    );
  });
});

describe("setColumnsHidden", () => {
  const all = ["a", "b", "c", "d"];
  const sorted = (s: ReadonlySet<string>) => [...s].sort();

  it("hides every column but the first listed, so the grid is never empty", () => {
    assert.deepStrictEqual(sorted(setColumnsHidden(new Set(), all, true, all)), ["b", "c", "d"]);
    // Listed in another order (sorted panel): the first of the list stays.
    assert.deepStrictEqual(sorted(setColumnsHidden(new Set(), ["c", "a", "b", "d"], true, all)), ["a", "b", "d"]);
  });

  it("hides only the listed columns when others stay shown", () => {
    assert.deepStrictEqual(sorted(setColumnsHidden(new Set(["a"]), ["b", "c"], true, all)), ["a", "b", "c"]);
  });

  it("shows the listed columns and keeps the others as they were", () => {
    assert.deepStrictEqual(sorted(setColumnsHidden(new Set(["a", "b", "c"]), ["b", "c"], false, all)), ["a"]);
    assert.deepStrictEqual(sorted(setColumnsHidden(new Set(["b", "c", "d"]), all, false, all)), []);
  });
});
