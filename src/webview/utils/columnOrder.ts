/**
 * Display order of the grid's columns, changed by dragging a column header
 * or a row of the Columns panel. The data is untouched: rows are keyed by
 * column name, so only the order in which columns are drawn changes.
 */

/** Where a dragged column lands relative to the column under the cursor. */
export type DropSide = 'before' | 'after';

/** dataTransfer type of a dragged column, so drops of files or text are ignored. */
export const COLUMN_DRAG_TYPE = 'application/x-f4data-column';

/**
 * The source columns in the user's order. Columns the order does not know
 * (a refreshed query added them) go at the end; columns that no longer
 * exist are dropped.
 */
export function applyColumnOrder(source: string[], order: string[] | null): string[] {
  if (!order) {
    return source;
  }
  const known = new Set(source);
  const kept = order.filter((c) => known.has(c));
  const keptSet = new Set(kept);
  return [...kept, ...source.filter((c) => !keptSet.has(c))];
}

/**
 * `columns` with `column` moved before or after `target`, or null when
 * nothing changes.
 */
export function moveInOrder(
  columns: string[],
  column: string,
  target: string,
  side: DropSide
): string[] | null {
  if (column === target || !columns.includes(column)) {
    return null;
  }
  const next = columns.filter((c) => c !== column);
  const at = next.indexOf(target);
  if (at < 0) {
    return null;
  }
  next.splice(side === 'before' ? at : at + 1, 0, column);
  return next.every((c, i) => c === columns[i]) ? null : next;
}
