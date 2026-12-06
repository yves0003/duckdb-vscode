/**
 * Tests for the grid's column display order (drag a header or a Columns
 * panel row).
 *
 * Run with: npx tsx --test src/test/columnOrder.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert";
import { applyColumnOrder, moveInOrder } from "../webview/utils/columnOrder";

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
