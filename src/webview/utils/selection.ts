/**
 * Cell selection of the results grid, as plain functions so they can be
 * unit-tested without a browser.
 *
 * A selection is two corners in display coordinates: `row` is an absolute
 * row index in the (filtered, sorted) result, `col` a position in the
 * grid's display order. Callers map positions to column names with the
 * display-ordered `columns` array, so moved columns copy the right data.
 */
import { formatValue, formatTableAsText } from './format';

export interface CellPosition {
  row: number;
  col: number;
}

export interface Selection {
  start: CellPosition;
  end: CellPosition;
}

export interface SelectionBounds {
  minRow: number;
  maxRow: number;
  minCol: number;
  maxCol: number;
}

/** The selection as a rectangle, whichever corner was clicked first. */
export function selectionBounds(selection: Selection): SelectionBounds {
  return {
    minRow: Math.min(selection.start.row, selection.end.row),
    maxRow: Math.max(selection.start.row, selection.end.row),
    minCol: Math.min(selection.start.col, selection.end.col),
    maxCol: Math.max(selection.start.col, selection.end.col),
  };
}

export function isCellInSelection(selection: Selection | null, row: number, col: number): boolean {
  if (!selection) {
    return false;
  }
  const b = selectionBounds(selection);
  return row >= b.minRow && row <= b.maxRow && col >= b.minCol && col <= b.maxCol;
}

/** Every row of the result, for these columns (a click on a header). */
export function isWholeColumnSelection(selection: Selection | null, col: number, rowCount: number): boolean {
  if (!selection) {
    return false;
  }
  const b = selectionBounds(selection);
  return col >= b.minCol && col <= b.maxCol && b.minRow === 0 && b.maxRow === rowCount - 1;
}

/** Every column, for these rows (a click on a row number). */
export function isWholeRowSelection(selection: Selection | null, row: number, columnCount: number): boolean {
  if (!selection) {
    return false;
  }
  const b = selectionBounds(selection);
  return row >= b.minRow && row <= b.maxRow && b.minCol === 0 && b.maxCol === columnCount - 1;
}

export interface SelectionTextOptions {
  /** Display-ordered column names. */
  columns: string[];
  /** Row by absolute index, or undefined when it is not loaded yet. */
  lookupRow: (row: number) => Record<string, unknown> | null | undefined;
  /** Most rows copied; later rows are replaced by `truncatedNote`. */
  rowCap: number;
  /** Last line when the selection is longer than `rowCap`. */
  truncatedNote: (rowCap: number) => string;
}

/**
 * Text copied for a selection: one cell alone as its raw value, otherwise
 * tab-separated lines without a header. Rows not loaded yet become empty
 * cells, so columns stay aligned.
 */
export function selectionText(selection: Selection, options: SelectionTextOptions): string {
  const { columns, lookupRow, rowCap, truncatedNote } = options;
  const { minRow, maxRow, minCol, maxCol } = selectionBounds(selection);
  const selectedCols = columns.slice(minCol, maxCol + 1);
  if (minRow === maxRow && minCol === maxCol) {
    const row = lookupRow(minRow);
    return row ? formatValue(row[columns[minCol]]) : '';
  }
  const lastRow = Math.min(maxRow, minRow + rowCap - 1);
  const lines: string[] = [];
  for (let r = minRow; r <= lastRow; r++) {
    const row = lookupRow(r);
    lines.push(selectedCols.map((col) => (row ? formatValue(row[col]) : '')).join('\t'));
  }
  if (maxRow > lastRow) {
    lines.push(truncatedNote(rowCap));
  }
  return lines.join('\n');
}

/**
 * The "Copy table" columns: the grid's columns in display order, without
 * hidden ones, when the host returned all of them; otherwise the host's.
 */
export function copyColumnsInDisplayOrder(shown: string[], copied: string[]): string[] {
  const available = new Set(copied);
  return shown.length > 0 && shown.every((c) => available.has(c)) ? shown : copied;
}

/** Tab-separated table with a header line, in the grid's display order. */
export function copyTableText(shown: string[], copied: string[], rows: Record<string, unknown>[]): string {
  return formatTableAsText(copyColumnsInDisplayOrder(shown, copied), rows);
}
