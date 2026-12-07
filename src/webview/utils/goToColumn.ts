/**
 * "Go to column": where to scroll the grid so a column is in view. A plain
 * function, so it can be unit-tested without a browser.
 */

export interface ColumnScrollInput {
  /** Left edge of the column in the scrolled content, in px. */
  columnLeft: number;
  columnWidth: number;
  /** Width of the sticky row-number column, which covers the left edge. */
  stickyWidth: number;
  /** Visible width of the grid (minus anything covering its right side). */
  viewportWidth: number;
  /** Largest possible scrollLeft. */
  maxScroll: number;
}

/**
 * scrollLeft that centers the column in the part of the grid not covered
 * by the row numbers; a column wider than that space is aligned on its
 * left edge, so its name shows. Clamped to the scrollable range.
 */
export function columnScrollLeft({ columnLeft, columnWidth, stickyWidth, viewportWidth, maxScroll }: ColumnScrollInput): number {
  const space = Math.max(0, viewportWidth - stickyWidth);
  const margin = columnWidth >= space ? 0 : (space - columnWidth) / 2;
  const left = columnLeft - stickyWidth - margin;
  return Math.round(Math.min(Math.max(0, left), Math.max(0, maxScroll)));
}
