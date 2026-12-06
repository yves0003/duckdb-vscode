/**
 * Tests for the results grid's cell selection and copy text
 * (src/webview/utils/selection.ts), including moved columns.
 *
 * Run with: npx tsx --test src/test/selection.test.ts
 */
import { describe, it } from "node:test";
import assert from "node:assert";
import {
  type Selection,
  selectionBounds,
  isCellInSelection,
  isWholeRowSelection,
  isWholeColumnSelection,
  selectionText,
  copyColumnsInDisplayOrder,
  copyTableText,
} from "../webview/utils/selection";
import { moveInOrder } from "../webview/utils/columnOrder";

const sel = (r1: number, c1: number, r2 = r1, c2 = c1): Selection => ({
  start: { row: r1, col: c1 },
  end: { row: r2, col: c2 },
});

const rows: Record<string, unknown>[] = [
  { id: 1, name: "Alice", amount: 1234567.5, note: null },
  { id: 2, name: "Bob", amount: 10, note: { k: "v" } },
  { id: 3, name: "Chloé", amount: -3, note: "x" },
];
const lookupRow = (r: number) => rows[r];
const textOf = (selection: Selection, columns: string[], rowCap = 100) =>
  selectionText(selection, {
    columns,
    lookupRow,
    rowCap,
    truncatedNote: (cap) => `-- truncated at ${cap}`,
  });

describe("selection bounds", () => {
  it("is the same rectangle whichever corner came first", () => {
    const expected = { minRow: 1, maxRow: 4, minCol: 0, maxCol: 2 };
    assert.deepStrictEqual(selectionBounds(sel(1, 0, 4, 2)), expected);
    assert.deepStrictEqual(selectionBounds(sel(4, 2, 1, 0)), expected);
    assert.deepStrictEqual(selectionBounds(sel(1, 2, 4, 0)), expected);
  });

  it("tells which cells, whole rows and whole columns are selected", () => {
    assert.strictEqual(isCellInSelection(null, 0, 0), false);
    assert.strictEqual(isCellInSelection(sel(2, 1, 0, 0), 1, 1), true);
    assert.strictEqual(isCellInSelection(sel(2, 1, 0, 0), 1, 2), false);

    // Row 1 across all 4 columns.
    assert.strictEqual(isWholeRowSelection(sel(1, 0, 1, 3), 1, 4), true);
    assert.strictEqual(isWholeRowSelection(sel(1, 0, 1, 2), 1, 4), false);
    // Column 2 over all 3 rows.
    assert.strictEqual(isWholeColumnSelection(sel(0, 2, 2, 2), 2, 3), true);
    assert.strictEqual(isWholeColumnSelection(sel(0, 2, 1, 2), 2, 3), false);
  });
});

describe("selectionText", () => {
  const columns = ["id", "name", "amount", "note"];

  it("copies one cell as its raw value", () => {
    assert.strictEqual(textOf(sel(0, 2), columns), "1234567.5");
    assert.strictEqual(textOf(sel(0, 3), columns), "NULL");
    assert.strictEqual(textOf(sel(1, 3), columns), '{"k":"v"}');
  });

  it("copies a range as tab-separated lines without a header", () => {
    assert.strictEqual(textOf(sel(2, 2, 0, 1), columns), "Alice\t1234567.5\nBob\t10\nChloé\t-3");
  });

  it("follows the display order after a column was moved", () => {
    // "amount" dragged before "id": display position 0 is now "amount".
    const moved = moveInOrder(columns, "amount", "id", "before")!;
    assert.deepStrictEqual(moved, ["amount", "id", "name", "note"]);
    assert.strictEqual(textOf(sel(1, 0), moved), "10");
    assert.strictEqual(textOf(sel(0, 0, 1, 1), moved), "1234567.5\t1\n10\t2");
  });

  it("keeps columns aligned when rows are not loaded yet", () => {
    const text = selectionText(sel(0, 0, 2, 1), {
      columns,
      lookupRow: (r) => (r === 1 ? undefined : rows[r]),
      rowCap: 100,
      truncatedNote: () => "",
    });
    assert.strictEqual(text, "1\tAlice\n\t\n3\tChloé");
  });

  it("stops at the row cap and says so", () => {
    assert.strictEqual(textOf(sel(0, 0, 2, 0), columns, 2), "1\n2\n-- truncated at 2");
  });
});

describe("copy table", () => {
  it("uses the grid's order when the host returned the same columns", () => {
    assert.deepStrictEqual(copyColumnsInDisplayOrder(["b", "a"], ["a", "b"]), ["b", "a"]);
    assert.strictEqual(
      copyTableText(["name", "id"], ["id", "name"], [{ id: 1, name: "Alice" }]),
      "name\tid\nAlice\t1"
    );
  });

  it("leaves out columns hidden from the grid", () => {
    assert.deepStrictEqual(copyColumnsInDisplayOrder(["c", "a"], ["a", "b", "c"]), ["c", "a"]);
    assert.strictEqual(
      copyTableText(["name"], ["id", "name"], [{ id: 1, name: "Alice" }]),
      "name\nAlice"
    );
  });

  it("keeps the host's columns when the grid shows one it did not return", () => {
    assert.deepStrictEqual(copyColumnsInDisplayOrder(["a", "x"], ["a", "b"]), ["a", "b"]);
    assert.deepStrictEqual(copyColumnsInDisplayOrder([], ["a", "b"]), ["a", "b"]);
  });
});
