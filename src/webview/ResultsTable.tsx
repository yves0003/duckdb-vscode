import React, { useState, useMemo, useRef, useCallback, useEffect, useLayoutEffect, useId } from 'react';
import type { ColumnStats, StatementCacheMeta, PageData } from './types';
import { useCrossCounts } from './useCrossCounts';
import { ColumnsPanel } from './ColumnsPanel';
import { Modal } from './ui/Modal';
import { SqlModal } from './ui/SqlModal';
import { JsonSyntaxHighlight } from './ui/JsonHighlight';
import { CellValue } from './ui/CellValue';
import { SqlPreview } from './ui/SqlHighlight';
import {
  FilterBar,
  FilterState,
  ColumnFilter,
  createInitialFilterState,
  filtersToWhereClause,
} from './ui/FilterBar';
import { ColumnFilterPopover } from './ui/ColumnFilterPopover';
import { formatTableAsText } from './utils/format';
import { Copy, Download, ExternalLink, ChevronDown, Filter, BarChart2, ArrowUp, ArrowDown, ChevronsUpDown, RefreshCw, Save, RotateCcw, LocateFixed } from 'lucide-react';
import { GoToColumn } from './ui/GoToColumn';
import { columnScrollLeft } from './utils/goToColumn';
import { CopyButton } from './ui/CopyButton';
import { IconButton } from './ui/IconButton';
import { PopoverMenu } from './ui/PopoverMenu';
import { useToast } from './ui/useToast';
import { Toast } from './ui/Toast';
import './styles.css';
import { l10n } from './l10n';
import { useGridSettings } from './gridSettings';
import { applyColumnOrder, moveInOrder, setColumnsHidden, COLUMN_DRAG_TYPE, type DropSide } from './utils/columnOrder';
import {
  type Selection,
  selectionBounds,
  isCellInSelection,
  isWholeRowSelection,
  isWholeColumnSelection,
  selectionText,
  copyTableText,
} from './utils/selection';

// Get VS Code API (exposed globally from index.tsx)
function getVscodeApi() {
  return (window as unknown as { vscodeApi: { postMessage: (msg: unknown) => void } }).vscodeApi;
}

// ============================================================================
// VIRTUALIZATION CONSTANTS
// ============================================================================

/** Initial row-height guess; replaced by measurement after first paint. */
const DEFAULT_ROW_HEIGHT = 20;
/** Rows rendered above/below the visible viewport for smooth scrolling. */
const OVERSCAN_ROWS = 40;
/**
 * Rows held in the in-memory row cache. Older/farther chunks are evicted when
 * the cache holds more chunks than this budget allows (16 chunks at the
 * default 500-row page size), so memory use does not depend on the page size.
 */
const MAX_CACHED_ROWS = 8000;

/**
 * VS Code context-menu context for the grid. Hides the default
 * Cut/Copy/Paste (cells are read-only) so the menu shows only the
 * extension's own Copy (see the webview/context menu in package.json).
 */
const GRID_CONTEXT_MENU = JSON.stringify({
  webviewSection: 'f4dataprqtResultsGrid',
  preventDefaultContextMenuItems: true,
});
/**
 * Browsers cap the rendered pixel height of a single element. In the Chromium
 * build backing the VS Code webview that ceiling is 2^24 = 16,777,216px
 * (elements taller than this are silently clamped, which would map the full
 * scrollbar onto only part of the data). A naive `totalRows * rowHeight`
 * scroll surface hits this around ~440k rows at ~38px/row, leaving everything
 * past it unreachable (issue #10).
 *
 * We keep the scroll surface safely under that ceiling and, when the ideal
 * height exceeds it, compress: DOM scroll is scaled up to a virtual scroll
 * position so the full result set stays reachable (the scrollbar just becomes
 * coarser the larger the result). Staying strictly below 2^24 guarantees the
 * browser never clamps, so the scaled mapping is exact end-to-end.
 */
const MAX_SCROLL_SURFACE = 16_000_000;

// ============================================================================
// RESULTS TABLE - Display component for a single statement's results
// ============================================================================

export interface ResultsTableProps {
  meta: StatementCacheMeta;
  initialPage: PageData;
  /** Chunk size used for virtualized fetches. Server returns pages of this size. */
  pageSize: number;
  maxCopyRows: number;
  /**
   * When true, the cell expansion modal exposes a Save button that persists
   * edits back to the source. Only set by the host when the cache is the
   * full unbounded source and the format supports DuckDB COPY write-back.
   */
  editable?: boolean;
  hasResults?: boolean;
  statementIndex?: number;
  totalStatements?: number;
  // Collapsible mode props
  isCollapsible?: boolean;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
}

type SortDirection = 'asc' | 'desc' | null;

export function ResultsTable({
  meta,
  initialPage,
  pageSize,
  maxCopyRows,
  editable = false,
  hasResults = true,
  statementIndex,
  totalStatements,
  isCollapsible = false,
  isExpanded = true,
  onToggleExpand,
}: ResultsTableProps) {
  const { cacheId, sql, columns: sourceColumns, columnTypes: sourceColumnTypes, totalRows, executionTime } = meta;

  // ---- Column order and visibility (display only) ----
  // Columns dragged in the header or the Columns panel, and columns hidden
  // from the Columns panel. Only the webview changes: rows are keyed by
  // column name, so nothing is re-queried.
  // `orderedColumns`: every column, in display order (the Columns panel).
  // `columns` / `columnTypes`: the columns shown in the grid; everything that
  // works with column positions (selection, copy, headers) uses these.
  const [columnOrder, setColumnOrder] = useState<string[] | null>(null);
  const [hiddenColumns, setHiddenColumns] = useState<ReadonlySet<string>>(() => new Set());
  const orderedColumns = useMemo(() => applyColumnOrder(sourceColumns, columnOrder), [sourceColumns, columnOrder]);
  const typeOfColumn = useMemo(
    () => new Map(sourceColumns.map((c, i) => [c, sourceColumnTypes[i] || 'VARCHAR'])),
    [sourceColumns, sourceColumnTypes]
  );
  const orderedColumnTypes = useMemo(
    () => orderedColumns.map((c) => typeOfColumn.get(c) ?? 'VARCHAR'),
    [orderedColumns, typeOfColumn]
  );
  const columns = useMemo(
    () => (hiddenColumns.size === 0 ? orderedColumns : orderedColumns.filter((c) => !hiddenColumns.has(c))),
    [orderedColumns, hiddenColumns]
  );
  const columnTypes = useMemo(() => columns.map((c) => typeOfColumn.get(c) ?? 'VARCHAR'), [columns, typeOfColumn]);
  const isColumnOrderChanged = orderedColumns.some((c, i) => c !== sourceColumns[i]);
  const hiddenCount = sourceColumns.length - columns.length;
  const columnsRef = useRef(columns);
  columnsRef.current = columns;
  const orderedColumnsRef = useRef(orderedColumns);
  orderedColumnsRef.current = orderedColumns;

  // Numeric columns shown without thousands separators (codes, ids…), on
  // top of the fileViewer.numberFormat setting.
  const [rawNumberColumns, setRawNumberColumns] = useState<ReadonlySet<string>>(() => new Set());
  const toggleRawNumbers = useCallback((column: string) => {
    setRawNumberColumns((prev) => {
      const next = new Set(prev);
      if (!next.delete(column)) next.add(column);
      return next;
    });
  }, []);

  // ---- Sort / filter state ----
  const [sort, setSort] = useState<{ column: string | null; direction: SortDirection }>({
    column: initialPage.sortColumn || null,
    direction: initialPage.sortDirection || null,
  });
  const [filterState, setFilterState] = useState<FilterState>(createInitialFilterState());
  const [filteredRowCount, setFilteredRowCount] = useState<number>(totalRows);
  const [filterPopover, setFilterPopover] = useState<{
    column: string;
    columnType: string;
    position: { top: number; left: number };
  } | null>(null);
  const [distinctValues, setDistinctValues] = useState<{ value: string; count: number }[]>([]);
  const [columnCardinality, setColumnCardinality] = useState<number>(0);
  const [loadingDistinct, setLoadingDistinct] = useState(false);

  // ---- Virtualized chunk cache ----
  // Map<chunkIndex, rows[]> — chunk i covers rows [i*pageSize .. i*pageSize + pageSize - 1].
  const [chunks, setChunks] = useState<Map<number, Record<string, unknown>[]>>(() => {
    const m = new Map<number, Record<string, unknown>[]>();
    if (initialPage.rows.length > 0) {
      // Server may return more than one chunk's worth in initialPage; split.
      for (let i = 0; i < initialPage.rows.length; i += pageSize) {
        const idx = Math.floor((initialPage.offset + i) / pageSize);
        m.set(idx, initialPage.rows.slice(i, i + pageSize));
      }
    }
    return m;
  });
  /** Set of chunk indexes with an in-flight fetch (avoids duplicate requests). */
  const pendingChunks = useRef<Set<number>>(new Set());
  /** LRU access timestamps per chunk, for eviction. */
  const chunkAccess = useRef<Map<number, number>>(new Map());
  /**
   * Bumped on every sort/filter/cacheId reset. Echoed in pageData responses
   * so we drop stale chunks from prior queries (e.g. response for old sort
   * landing after the user has already changed sort).
   */
  const cacheVersion = useRef(0);

  // ---- Scroll viewport state ----
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);
  const [rowHeight, setRowHeight] = useState(DEFAULT_ROW_HEIGHT);
  const tableWrapperRef = useRef<HTMLDivElement>(null);
  const firstRenderedRowRef = useRef<HTMLTableRowElement>(null);
  const headerRowRef = useRef<HTMLTableRowElement>(null);
  const [headerHeight, setHeaderHeight] = useState(0);

  // ---- Misc UI state ----
  const [showSqlModal, setShowSqlModal] = useState(false);
  /**
   * Column widths. Keyed by column name. The synthetic key `__rownum__`
   * holds the user-overridden width of the row-number gutter; if absent,
   * the gutter falls back to a digit-derived default.
   */
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  /** Grid font size in px from the fileViewer.fontSize setting; 0 = editor size. */
  const { fontSize: gridFontSize, cellPaddingVertical, cellPaddingHorizontal, numberFormat } = useGridSettings();
  // Cell spacing goes through CSS variables used by the .results-grid rules.
  const gridStyle = {
    ...(gridFontSize ? { fontSize: gridFontSize } : {}),
    '--cell-pad-y': `${cellPaddingVertical}px`,
    '--cell-pad-x': `${cellPaddingHorizontal}px`,
  } as React.CSSProperties;
  /**
   * The cell currently shown in the expansion / edit modal. When `editable`
   * is true and this cell's row is cached (so we have a __rowid), the modal
   * exposes a Save button.
   */
  const [expandedCell, setExpandedCell] = useState<{
    value: unknown;
    column: string;
    columnType: string;
    rowIndex: number;
    colIndex: number;
    rowId: number | null;
  } | null>(null);
  /**
   * In-flight cell save. Wires the modal's "Saving…" state and routes the
   * `cellUpdated` response back to the right column for cache patching.
   */
  const [cellSave, setCellSave] = useState<{
    rowId: number;
    column: string;
    columnType: string;
  } | null>(null);
  const [cellSaveError, setCellSaveError] = useState<string | null>(null);

  // Selection state — uses ABSOLUTE row indexes (over the full filtered result set).
  const [selection, setSelection] = useState<Selection | null>(null);

  // Selections are column positions, so they are cleared when columns move
  // or are hidden. Moves apply to the full order, so hidden columns keep
  // their place.
  const moveColumn = useCallback((column: string, target: string, side: DropSide) => {
    const next = moveInOrder(orderedColumnsRef.current, column, target, side);
    if (!next) return;
    setColumnOrder(next);
    setSelection(null);
  }, []);
  const resetColumnOrder = useCallback(() => {
    setColumnOrder(null);
    setSelection(null);
  }, []);
  const toggleColumnVisibility = useCallback((column: string) => {
    setHiddenColumns((prev) => {
      const next = new Set(prev);
      if (!next.delete(column)) {
        // Keep at least one column in the grid.
        if (columnsRef.current.length <= 1) return prev;
        next.add(column);
      }
      return next;
    });
    setSelection(null);
  }, []);
  const showAllColumns = useCallback(() => {
    setHiddenColumns(new Set());
    setSelection(null);
  }, []);
  // Hide or show several columns at once (eye of the Columns panel's
  // heading); one column always stays in the grid.
  const setManyColumnsHidden = useCallback((targets: string[], hide: boolean) => {
    setHiddenColumns((prev) => setColumnsHidden(prev, targets, hide, orderedColumnsRef.current));
    setSelection(null);
  }, []);

  // Header drag: the column being dragged and where it would land.
  const draggedColumnRef = useRef<string | null>(null);
  const [draggedColumn, setDraggedColumn] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ column: string; side: DropSide } | null>(null);
  const endColumnDrag = useCallback(() => {
    draggedColumnRef.current = null;
    setDraggedColumn(null);
    setDropTarget(null);
  }, []);

  const toast = useToast();

  // ---- Columns panel ----
  const [showColumnsPanel, setShowColumnsPanel] = useState(false);
  const [columnsPanelWidth, setColumnsPanelWidth] = useState(() => {
    const maxWidth = Math.min(800, Math.floor(window.innerWidth * 0.5));
    return Math.max(320, Math.min(maxWidth, Math.floor(window.innerWidth * 0.35)));
  });
  const [initialExpandedColumn, setInitialExpandedColumn] = useState<string | null>(null);
  const [columnStatsMap, setColumnStatsMap] = useState<Record<string, ColumnStats | null>>({});

  // ---- "Cross with" (Columns panel) ----
  // Chosen per column; counts dropped when filters change, like the stats.
  const cross = useCrossCounts((groupColumn, itemColumn) => {
    if (!cacheId) return false;
    getVscodeApi()?.postMessage({
      type: 'requestCrossCounts',
      cacheId,
      groupColumn,
      itemColumn,
      whereClause: activeWhereClause,
    });
    return true;
  }, l10n.t("Failed to count combinations"));
  const { receive: crossReceive, clearCounts: crossClearCounts } = cross;
  const [loadingStatsColumn, setLoadingStatsColumn] = useState<string | null>(null);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [columnSummaries, setColumnSummaries] = useState<Array<{ name: string; distinctCount: number; nullPercent: number; inferredType: string }>>([]);
  const [loadingSummaries, setLoadingSummaries] = useState(false);
  const [summariesLoaded, setSummariesLoaded] = useState(false);

  const [copyLoading, setCopyLoading] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // --------------------------------------------------------------------------
  // Effect: reset everything when the underlying query changes (cacheId).
  // --------------------------------------------------------------------------
  useEffect(() => {
    cacheVersion.current++;
    pendingChunks.current.clear();
    chunkAccess.current.clear();
    setColumnStatsMap({});
    setColumnSummaries([]);
    setSummariesLoaded(false);
    setLoadingStatsColumn(null);
    setStatsError(null);
    setShowColumnsPanel(false);
    setInitialExpandedColumn(null);
    setFilterState(createInitialFilterState());
    setFilteredRowCount(totalRows);
    setDistinctValues([]);
    setColumnCardinality(0);
    setFilterPopover(null);
    setIsRefreshing(false);
    setSelection(null);
    setScrollTop(0);
    if (tableWrapperRef.current) tableWrapperRef.current.scrollTop = 0;
  }, [cacheId, totalRows]);

  // --------------------------------------------------------------------------
  // Effect: when initialPage changes (refresh / new query), seed cache.
  // --------------------------------------------------------------------------
  useEffect(() => {
    const m = new Map<number, Record<string, unknown>[]>();
    if (initialPage.rows.length > 0) {
      for (let i = 0; i < initialPage.rows.length; i += pageSize) {
        const idx = Math.floor((initialPage.offset + i) / pageSize);
        m.set(idx, initialPage.rows.slice(i, i + pageSize));
        chunkAccess.current.set(idx, Date.now());
      }
    }
    setChunks(m);
    setSort({
      column: initialPage.sortColumn || null,
      direction: initialPage.sortDirection || null,
    });
  }, [initialPage, pageSize]);

  // --------------------------------------------------------------------------
  // Scroll + resize tracking.
  // --------------------------------------------------------------------------
  useEffect(() => {
    const el = tableWrapperRef.current;
    if (!el) return;

    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setScrollTop(el.scrollTop);
      });
    };
    el.addEventListener('scroll', onScroll, { passive: true });

    const ro = 'ResizeObserver' in window
      ? new ResizeObserver(() => setViewportHeight(el.clientHeight))
      : null;
    ro?.observe(el);
    setViewportHeight(el.clientHeight);

    return () => {
      el.removeEventListener('scroll', onScroll);
      ro?.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [cacheId]);

  // Measure row + header height after first paint to keep math accurate.
  useLayoutEffect(() => {
    if (headerRowRef.current) {
      const h = headerRowRef.current.offsetHeight;
      if (h > 0 && Math.abs(h - headerHeight) > 0.5) setHeaderHeight(h);
    }
    if (firstRenderedRowRef.current) {
      const h = firstRenderedRowRef.current.offsetHeight;
      if (h > 0 && Math.abs(h - rowHeight) > 0.5) setRowHeight(h);
    }
  });

  // --------------------------------------------------------------------------
  // Compute the visible row range and which chunks back it.
  //
  // The scroll surface is capped at MAX_SCROLL_SURFACE so it never exceeds the
  // browser's max element height (issue #10). When the ideal height
  // (filteredRowCount * rowHeight) fits under the cap, `scrollScale === 1` and
  // this is a plain 1:1 virtualization. When it doesn't, the DOM scrollTop is
  // linearly scaled up to a "virtual" scroll position so every row stays
  // reachable, and the rendered slice is positioned to track the viewport.
  // --------------------------------------------------------------------------
  const visibleHeight = Math.max(0, viewportHeight - headerHeight);
  const idealTotalHeight = filteredRowCount * rowHeight;
  const scrollSurfaceHeight = Math.min(idealTotalHeight, MAX_SCROLL_SURFACE);
  // The DOM's scrollTop range and the virtual (ideal) scroll range. Their
  // ratio is the compression factor (>= 1; exactly 1 when not compressed).
  const domScrollRange = Math.max(1, scrollSurfaceHeight - visibleHeight);
  const virtualScrollRange = Math.max(0, idealTotalHeight - visibleHeight);
  const scrollScale = virtualScrollRange / domScrollRange;
  const virtualScrollTop = Math.min(virtualScrollRange, scrollTop * scrollScale);

  const firstVisible = Math.max(0, Math.floor(virtualScrollTop / rowHeight));
  const lastVisible = Math.min(
    filteredRowCount,
    Math.ceil((virtualScrollTop + visibleHeight) / rowHeight)
  );
  // Fractional (sub-row) part of the scroll position at the viewport top.
  const fractional = virtualScrollTop - firstVisible * rowHeight;
  // Cap overscan above the first visible row so the top spacer never goes
  // negative under compression (which would misalign the rendered slice).
  const aboveCapacity = Math.floor(Math.max(0, scrollTop - fractional) / rowHeight);
  const overscanAbove = Math.min(OVERSCAN_ROWS, aboveCapacity);
  const renderStart = Math.max(0, firstVisible - overscanAbove);
  const renderEnd = Math.min(filteredRowCount, lastVisible + OVERSCAN_ROWS);
  // Position the rendered slice at the current scroll position. In the
  // non-compressed case this reduces exactly to `renderStart * rowHeight`.
  const renderedHeight = (renderEnd - renderStart) * rowHeight;
  const topSpacerHeight = Math.max(
    0,
    scrollTop - fractional - (firstVisible - renderStart) * rowHeight
  );
  const bottomSpacerHeight = Math.max(
    0,
    scrollSurfaceHeight - topSpacerHeight - renderedHeight
  );

  // --------------------------------------------------------------------------
  // Helper: build the active where clause from filter state.
  // --------------------------------------------------------------------------
  const getActiveWhereClause = useCallback((): string => {
    if (filterState.isPaused) return '';
    return filtersToWhereClause(filterState.filters);
  }, [filterState]);

  // --------------------------------------------------------------------------
  // Fetch a single chunk by index. Used both for fill-in during scroll and
  // for a fresh load after sort/filter reset (chunkIdx=0 after clearing).
  // --------------------------------------------------------------------------
  const fetchChunk = useCallback(
    (chunkIdx: number, opts?: { sortColumn?: string | null; sortDirection?: SortDirection; whereClause?: string }) => {
      if (!cacheId) return;
      if (pendingChunks.current.has(chunkIdx)) return;
      pendingChunks.current.add(chunkIdx);
      const vscode = getVscodeApi();
      vscode?.postMessage({
        type: 'requestPage',
        cacheId,
        offset: chunkIdx * pageSize,
        sortColumn: opts?.sortColumn ?? sort.column ?? undefined,
        sortDirection: opts?.sortDirection ?? sort.direction ?? undefined,
        whereClause: opts?.whereClause ?? getActiveWhereClause(),
        requestVersion: cacheVersion.current,
      });
    },
    [cacheId, pageSize, sort, getActiveWhereClause]
  );

  // --------------------------------------------------------------------------
  // Trigger fetches for chunks intersecting the visible window.
  // --------------------------------------------------------------------------
  useEffect(() => {
    if (!cacheId || filteredRowCount === 0) return;
    const firstChunk = Math.floor(renderStart / pageSize);
    const lastChunk = Math.floor(Math.max(renderStart, renderEnd - 1) / pageSize);
    for (let c = firstChunk; c <= lastChunk; c++) {
      if (!chunks.has(c) && !pendingChunks.current.has(c)) {
        fetchChunk(c);
      }
    }
  }, [renderStart, renderEnd, chunks, fetchChunk, cacheId, filteredRowCount, pageSize]);

  // --------------------------------------------------------------------------
  // Reset cache, scroll, and refetch chunk 0 — used when sort/filter changes.
  // --------------------------------------------------------------------------
  const resetAndReload = useCallback(
    (sortColumn: string | null, sortDirection: SortDirection, whereClause: string) => {
      cacheVersion.current++;
      pendingChunks.current.clear();
      chunkAccess.current.clear();
      setChunks(new Map());
      setSelection(null);
      if (tableWrapperRef.current) tableWrapperRef.current.scrollTop = 0;
      setScrollTop(0);
      // Fetch the first chunk immediately; the visible-range effect will
      // request additional chunks once the response arrives.
      fetchChunk(0, { sortColumn, sortDirection, whereClause });
    },
    [fetchChunk]
  );

  // --------------------------------------------------------------------------
  // Message handler — wire up incoming pageData / column stats / etc.
  // --------------------------------------------------------------------------
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const message = event.data;

      if (message.type === 'pageData' && message.data?.cacheId === cacheId) {
        // Drop stale responses from a prior cacheVersion (sort/filter changed).
        if (
          typeof message.requestVersion === 'number' &&
          message.requestVersion !== cacheVersion.current
        ) {
          return;
        }
        const data = message.data as PageData;
        const chunkIdx = Math.floor(data.offset / pageSize);
        pendingChunks.current.delete(chunkIdx);

        setFilteredRowCount(data.totalRows);
        setChunks((prev) => {
          const next = new Map(prev);
          next.set(chunkIdx, data.rows);
          chunkAccess.current.set(chunkIdx, Date.now());
          // LRU eviction: keep only the most-recently-used chunks that fit in
          // MAX_CACHED_ROWS, but never evict chunks in the visible render window.
          const maxChunks = Math.max(4, Math.ceil(MAX_CACHED_ROWS / pageSize));
          if (next.size > maxChunks) {
            const visibleFirst = Math.floor(renderStart / pageSize);
            const visibleLast = Math.floor(Math.max(renderStart, renderEnd - 1) / pageSize);
            const candidates = [...next.keys()].filter(
              (k) => k < visibleFirst || k > visibleLast
            );
            candidates.sort((a, b) => {
              const ta = chunkAccess.current.get(a) ?? 0;
              const tb = chunkAccess.current.get(b) ?? 0;
              return ta - tb;
            });
            const excess = next.size - maxChunks;
            for (let i = 0; i < excess && i < candidates.length; i++) {
              next.delete(candidates[i]);
              chunkAccess.current.delete(candidates[i]);
            }
          }
          return next;
        });
      } else if (message.type === 'columnStats' && message.cacheId === cacheId) {
        if (message.data) {
          setColumnStatsMap((prev) => ({ ...prev, [message.data.column]: message.data }));
        }
        setStatsError(message.error || null);
        setLoadingStatsColumn(null);
      } else if (message.type === 'crossCounts' && message.cacheId === cacheId) {
        crossReceive(message.groupColumn, message.itemColumn, message.data, message.error);
      } else if (message.type === 'columnSummaries' && message.cacheId === cacheId) {
        if (message.data) setColumnSummaries(message.data);
        setLoadingSummaries(false);
        setSummariesLoaded(true);
      } else if (message.type === 'distinctValues' && message.cacheId === cacheId) {
        setDistinctValues(message.data || []);
        setColumnCardinality(message.cardinality || 0);
        setLoadingDistinct(false);
      } else if (message.type === 'filterError' && message.cacheId === cacheId) {
        if (
          typeof message.requestVersion === 'number' &&
          message.requestVersion !== cacheVersion.current
        ) {
          return;
        }
        toast.show(message.error || l10n.t("Filter error"));
      } else if (message.type === 'copyData') {
        setCopyLoading(false);
        if (message.error) {
          toast.show(l10n.t("Copy failed"));
        } else if (message.data) {
          const { columns: copyColumns, rows: copyRows, maxCopyRows: limit } = message.data;
          // Same columns, in the order shown in the grid.
          const text = copyTableText(columnsRef.current, copyColumns, copyRows);
          navigator.clipboard.writeText(text).then(() => {
            const rowCount = copyRows.length;
            const label = rowCount >= limit
              ? l10n.t("{0} rows (limit)", rowCount.toLocaleString())
              : l10n.t("{0} rows", rowCount.toLocaleString());
            toast.show(l10n.t("Copied {0}", label));
          }).catch(() => {
            toast.show(l10n.t("Failed to copy"));
          });
        }
      } else if (message.type === 'refreshError') {
        setIsRefreshing(false);
        toast.show(message.error || l10n.t("Refresh failed"));
      } else if (message.type === 'cellUpdated') {
        // Match against in-flight cell save by rowId+column.
        if (
          !cellSave ||
          message.rowId !== cellSave.rowId ||
          message.column !== cellSave.column
        ) return;
        if (message.error) {
          setCellSaveError(message.error);
          setCellSave(null);
          return;
        }
        // Patch the cached chunk so the table reflects the new value
        // immediately, without round-tripping a fresh fetch.
        setChunks((prev) => {
          const next = new Map(prev);
          for (const [chunkIdx, rows] of next) {
            for (let i = 0; i < rows.length; i++) {
              const r = rows[i] as Record<string, unknown>;
              const rid = r.__rowid;
              const ridNum = typeof rid === 'bigint' ? Number(rid) : (typeof rid === 'number' ? rid : null);
              if (ridNum === message.rowId) {
                const updated = { ...r, [message.column]: message.newValue };
                const newRows = rows.slice();
                newRows[i] = updated;
                next.set(chunkIdx, newRows);
                return next;
              }
            }
          }
          return next;
        });
        setCellSave(null);
        setCellSaveError(null);
        setExpandedCell(null);
        toast.show(l10n.t("Cell saved"));
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [cacheId, pageSize, renderStart, renderEnd, toast, cellSave]);

  // --------------------------------------------------------------------------
  // Sort / filter handlers — all converge on resetAndReload.
  // --------------------------------------------------------------------------
  const handleSort = useCallback((column: string) => {
    let next: { column: string | null; direction: SortDirection };
    if (sort.column !== column) next = { column, direction: 'asc' };
    else if (sort.direction === 'asc') next = { column, direction: 'desc' };
    else next = { column: null, direction: null };
    setSort(next);
    resetAndReload(next.column, next.direction, getActiveWhereClause());
  }, [sort, resetAndReload, getActiveWhereClause]);

  const applyFilters = useCallback((newFilters: ColumnFilter[]) => {
    const clause = filtersToWhereClause(newFilters);
    resetAndReload(sort.column, sort.direction, clause);
  }, [resetAndReload, sort]);

  const handleAddFilter = useCallback((filter: ColumnFilter) => {
    const newFilters = [...filterState.filters, filter];
    setFilterState((prev) => ({ ...prev, filters: newFilters }));
    applyFilters(newFilters);
    setFilterPopover(null);
  }, [filterState.filters, applyFilters]);

  const handleRemoveFilter = useCallback((filterId: string) => {
    const newFilters = filterState.filters.filter((f) => f.id !== filterId);
    setFilterState((prev) => ({ ...prev, filters: newFilters }));
    applyFilters(newFilters);
  }, [filterState.filters, applyFilters]);

  const handleClearFilters = useCallback(() => {
    setFilterState(createInitialFilterState());
    resetAndReload(sort.column, sort.direction, '');
  }, [resetAndReload, sort]);

  const handleTogglePause = useCallback(() => {
    setFilterState((prev) => {
      const newPaused = !prev.isPaused;
      const clause = newPaused ? '' : filtersToWhereClause(prev.filters);
      resetAndReload(sort.column, sort.direction, clause);
      return { ...prev, isPaused: newPaused };
    });
  }, [resetAndReload, sort]);

  const handleOpenFilterPopover = useCallback((column: string, columnType: string, event: React.MouseEvent) => {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const tableRect = tableWrapperRef.current?.getBoundingClientRect();
    setFilterPopover({
      column,
      columnType,
      position: {
        top: rect.bottom - (tableRect?.top || 0) + 4,
        left: rect.left - (tableRect?.left || 0),
      },
    });
    setLoadingDistinct(true);
    getVscodeApi()?.postMessage({ type: 'requestDistinctValues', cacheId, column });
  }, [cacheId]);

  // --------------------------------------------------------------------------
  // Export, copy, refresh, navigation
  // --------------------------------------------------------------------------
  const handleExport = useCallback((format: 'csv' | 'parquet' | 'json' | 'jsonl' | 'csv-tab' | 'json-tab') => {
    getVscodeApi()?.postMessage({ type: 'export', cacheId, format });
  }, [cacheId]);

  const requestColumnSummaries = useCallback(() => {
    if (!cacheId || summariesLoaded) return;
    setLoadingSummaries(true);
    getVscodeApi()?.postMessage({ type: 'requestColumnSummaries', cacheId });
  }, [cacheId, summariesLoaded]);

  const activeWhereClause = useMemo(() => {
    if (filterState.isPaused || filterState.filters.length === 0) return undefined;
    return filtersToWhereClause(filterState.filters);
  }, [filterState]);

  // Clear column stats when filters change (stats need re-computation).
  useEffect(() => {
    setColumnStatsMap({});
    crossClearCounts();
  }, [activeWhereClause, crossClearCounts]);

  const requestColumnStats = useCallback((columnName: string) => {
    if (!cacheId) return;
    setLoadingStatsColumn(columnName);
    setStatsError(null);
    getVscodeApi()?.postMessage({
      type: 'requestColumnStats',
      cacheId,
      column: columnName,
      whereClause: activeWhereClause,
    });
  }, [cacheId, activeWhereClause]);

  // Only computes stats for the clicked column. The all-columns SUMMARIZE
  // is costly on wide/large results, so it runs only from the panel button.
  const openColumnStats = useCallback((columnName: string) => {
    if (showColumnsPanel && initialExpandedColumn === columnName) {
      setShowColumnsPanel(false);
      setInitialExpandedColumn(null);
    } else {
      setInitialExpandedColumn(columnName);
      setShowColumnsPanel(true);
      if (!columnStatsMap[columnName]) requestColumnStats(columnName);
    }
  }, [showColumnsPanel, initialExpandedColumn, requestColumnStats, columnStatsMap]);

  const handleColumnResize = useCallback((column: string, width: number) => {
    setColumnWidths((prev) => ({ ...prev, [column]: Math.max(50, width) }));
  }, []);

  /**
   * Row-number gutter width. Default scales with the digit count of the
   * largest visible row index so values like `10,000,000` don't clip.
   * Overridden when the user drags the gutter's resize handle.
   */
  const ROW_NUMBER_KEY = '__rownum__';
  const rowNumberWidth = useMemo(() => {
    if (columnWidths[ROW_NUMBER_KEY]) return columnWidths[ROW_NUMBER_KEY];
    // (filteredRowCount).toLocaleString() length × ~7px monospace + padding.
    const digits = Math.max(1, String(Math.max(filteredRowCount, 1)).length);
    const commas = Math.max(0, Math.floor((digits - 1) / 3));
    // ~8px per character at the default 11px row-number font.
    const charWidth = gridFontSize ? Math.max(8, (gridFontSize - 1) * 0.73) : 8;
    return Math.max(50, Math.ceil((digits + commas) * charWidth + 20));
  }, [columnWidths, filteredRowCount, gridFontSize]);
  const rowNumberStyle: React.CSSProperties = {
    width: rowNumberWidth,
    minWidth: rowNumberWidth,
    maxWidth: rowNumberWidth,
    // Row numbers stay one pixel smaller than the cells.
    ...(gridFontSize ? { fontSize: gridFontSize - 1 } : {}),
  };
  const handleRowNumberResize = useCallback(
    (width: number) => handleColumnResize(ROW_NUMBER_KEY, width),
    [handleColumnResize]
  );

  // ---- Go to column (Ctrl/Cmd+F, or the button of the stats bar) ----
  // Scrolls the grid to a column and flashes it; a hidden column is shown
  // first, then scrolled to once it is in the grid.
  const [showGoToColumn, setShowGoToColumn] = useState(false);
  const gridId = useId();
  const [flashColumn, setFlashColumn] = useState<{ index: number; key: number } | null>(null);
  const pendingGoToRef = useRef<string | null>(null);

  const scrollToColumn = useCallback((column: string) => {
    const wrapper = tableWrapperRef.current;
    const headerRow = headerRowRef.current;
    const index = columnsRef.current.indexOf(column);
    const header = headerRow?.children[index + 1] as HTMLElement | undefined;
    if (!wrapper || !headerRow || index < 0 || !header) return;
    const wrapperRect = wrapper.getBoundingClientRect();
    const headerRect = header.getBoundingClientRect();
    const rowNumbers = headerRow.children[0]?.getBoundingClientRect().width ?? 0;
    // The columns panel lies over the right of the grid when open.
    const covered = showColumnsPanel ? Math.min(columnsPanelWidth, wrapper.clientWidth / 2) : 0;
    const left = columnScrollLeft({
      columnLeft: headerRect.left - wrapperRect.left + wrapper.scrollLeft,
      columnWidth: headerRect.width,
      stickyWidth: rowNumbers,
      viewportWidth: wrapper.clientWidth - covered,
      maxScroll: wrapper.scrollWidth - wrapper.clientWidth,
    });
    const flash = () => setFlashColumn((prev) => ({ index, key: (prev?.key ?? 0) + 1 }));
    wrapper.focus({ preventScroll: true });
    if (Math.abs(left - wrapper.scrollLeft) < 2) {
      flash();
      return;
    }
    // Flash once the scroll is over: a far column (a hundred columns away)
    // takes a while to come into view, and would arrive already faded.
    // scrollend is not sent when the scroll is cut short, hence the timer.
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      wrapper.removeEventListener('scrollend', finish);
      window.clearTimeout(timer);
      flash();
    };
    const timer = window.setTimeout(finish, 1500);
    wrapper.addEventListener('scrollend', finish);
    wrapper.scrollTo({ left, behavior: 'smooth' });
  }, [showColumnsPanel, columnsPanelWidth]);

  const goToColumn = useCallback((column: string) => {
    setShowGoToColumn(false);
    if (hiddenColumns.has(column)) {
      pendingGoToRef.current = column;
      toggleColumnVisibility(column);
    } else {
      scrollToColumn(column);
    }
  }, [hiddenColumns, toggleColumnVisibility, scrollToColumn]);

  // A hidden column chosen: scroll once it is back in the grid.
  useEffect(() => {
    const pending = pendingGoToRef.current;
    if (pending && columns.includes(pending)) {
      pendingGoToRef.current = null;
      scrollToColumn(pending);
    }
  }, [columns, scrollToColumn]);

  // The flash lasts a moment; dropping it keeps later rows from flashing.
  useEffect(() => {
    if (!flashColumn) return;
    const timer = window.setTimeout(() => setFlashColumn(null), 2000);
    return () => window.clearTimeout(timer);
  }, [flashColumn]);

  const closeGoToColumn = useCallback(() => {
    setShowGoToColumn(false);
    tableWrapperRef.current?.focus({ preventScroll: true });
  }, []);

  const copyToClipboard = useCallback(async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.show(l10n.t("Copied {0}", label));
    } catch {
      toast.show(l10n.t("Failed to copy"));
    }
  }, [toast]);

  const copyFullTable = useCallback(() => {
    if (!cacheId || copyLoading) return;
    setCopyLoading(true);
    getVscodeApi()?.postMessage({ type: 'requestCopyData', cacheId });
  }, [cacheId, copyLoading]);

  const handleRefresh = useCallback(() => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    getVscodeApi()?.postMessage({ type: 'refreshQuery' });
  }, [isRefreshing]);

  /**
   * "Open in Editor" handler — receives whichever SQL the modal is
   * currently showing.
   *   - When the user is viewing the source query (`sqlToOpen === sql`),
   *     post `goToSource`. The host reveals the existing .sql editor tab
   *     when the panel was opened from a file, or creates a new untitled
   *     .sql doc otherwise.
   *   - When the user has the filtered/sorted form displayed, post
   *     `openAsSql` with that SQL so the host opens an untitled .sql
   *     doc containing the exact query they're looking at.
   */
  const handleOpenInEditor = useCallback((sqlToOpen: string) => {
    if (sqlToOpen === sql) {
      getVscodeApi()?.postMessage({ type: 'goToSource' });
    } else {
      getVscodeApi()?.postMessage({ type: 'openAsSql', sql: sqlToOpen });
    }
  }, [sql]);

  // --------------------------------------------------------------------------
  // Selection helpers — operate on absolute row indexes.
  // Lookups against `chunks` resolve only the rows that are currently cached;
  // un-cached rows in a selected range produce '—' on copy.
  // --------------------------------------------------------------------------
  const lookupRow = useCallback((rowIdx: number): Record<string, unknown> | null => {
    const chunkIdx = Math.floor(rowIdx / pageSize);
    const chunk = chunks.get(chunkIdx);
    return chunk ? chunk[rowIdx % pageSize] ?? null : null;
  }, [chunks, pageSize]);

  const isCellSelected = useCallback(
    (rowIdx: number, colIdx: number): boolean => isCellInSelection(selection, rowIdx, colIdx),
    [selection]
  );

  const isRowSelected = useCallback(
    (rowIdx: number): boolean => isWholeRowSelection(selection, rowIdx, columns.length),
    [selection, columns.length]
  );

  const isColumnSelected = useCallback(
    (colIdx: number): boolean => isWholeColumnSelection(selection, colIdx, filteredRowCount),
    [selection, filteredRowCount]
  );

  const handleCellClick = useCallback((rowIdx: number, colIdx: number, e: React.MouseEvent) => {
    if (e.shiftKey && selection) {
      setSelection((prev) => prev ? { start: prev.start, end: { row: rowIdx, col: colIdx } } : null);
    } else {
      const single = selection &&
        selection.start.row === selection.end.row &&
        selection.start.col === selection.end.col &&
        selection.start.row === rowIdx &&
        selection.start.col === colIdx;
      setSelection(single ? null : { start: { row: rowIdx, col: colIdx }, end: { row: rowIdx, col: colIdx } });
    }
  }, [selection]);

  const handleCellDoubleClick = useCallback((rowIdx: number, colIdx: number) => {
    const row = lookupRow(rowIdx);
    if (!row) return;
    const col = columns[colIdx];
    // __rowid is injected by the server (fetchPage) so the modal can edit
    // the right row regardless of the active sort / filter context.
    const rid = (row as Record<string, unknown>).__rowid;
    const rowId = typeof rid === 'bigint' ? Number(rid) : (typeof rid === 'number' ? rid : null);
    setExpandedCell({
      value: row[col],
      column: col,
      columnType: columnTypes[colIdx] || 'VARCHAR',
      rowIndex: rowIdx,
      colIndex: colIdx,
      rowId,
    });
    setCellSaveError(null);
  }, [lookupRow, columns, columnTypes]);

  /**
   * Save handler for the cell modal. Posts updateCell to the host, leaving
   * the modal in a saving state until the matching cellUpdated response
   * arrives in the message effect below.
   */
  const handleCellSave = useCallback((newValue: string | null) => {
    if (!expandedCell || expandedCell.rowId === null) return;
    setCellSave({
      rowId: expandedCell.rowId,
      column: expandedCell.column,
      columnType: expandedCell.columnType,
    });
    setCellSaveError(null);
    getVscodeApi()?.postMessage({
      type: 'updateCell',
      cacheId,
      rowId: expandedCell.rowId,
      column: expandedCell.column,
      columnType: expandedCell.columnType,
      newValue,
    });
  }, [expandedCell, cacheId]);

  const handleRowSelect = useCallback((rowIdx: number, e: React.MouseEvent) => {
    if (e.shiftKey && selection) {
      setSelection((prev) => prev ? { start: { row: prev.start.row, col: 0 }, end: { row: rowIdx, col: columns.length - 1 } } : null);
    } else {
      setSelection({ start: { row: rowIdx, col: 0 }, end: { row: rowIdx, col: columns.length - 1 } });
    }
  }, [selection, columns.length]);

  const handleColumnSelect = useCallback((colIdx: number, e: React.MouseEvent) => {
    if (e.shiftKey && selection) {
      setSelection((prev) => prev ? { start: { row: 0, col: prev.start.col }, end: { row: filteredRowCount - 1, col: colIdx } } : null);
    } else {
      setSelection({ start: { row: 0, col: colIdx }, end: { row: filteredRowCount - 1, col: colIdx } });
    }
  }, [selection, filteredRowCount]);

  const selectAll = useCallback(() => {
    if (filteredRowCount === 0) return;
    setSelection({ start: { row: 0, col: 0 }, end: { row: filteredRowCount - 1, col: columns.length - 1 } });
  }, [filteredRowCount, columns.length]);

  const getSelectionText = useCallback((): string => {
    /**
     * Cap selection-text materialization. With virtualized scroll, a
     * column-select on a 10M-row table would otherwise build a 10M-line
     * string (and most rows aren't cached anyway). The "Copy Table"
     * button is the right tool for full-result exports.
     */
    const SELECTION_ROW_CAP = 10_000;

    if (!selection) {
      // No explicit selection: copy the currently-rendered slice.
      const rendered: Record<string, unknown>[] = [];
      for (let r = renderStart; r < renderEnd; r++) {
        const row = lookupRow(r);
        if (row) rendered.push(row);
      }
      return formatTableAsText(columns, rendered);
    }
    return selectionText(selection, {
      columns,
      lookupRow,
      rowCap: SELECTION_ROW_CAP,
      // Mention this in-line so the user knows why the copy is shorter.
      truncatedNote: (cap) => l10n.t('-- truncated at {0} rows; use "Copy Table" for the full export', cap.toLocaleString()),
    });
  }, [selection, columns, lookupRow, renderStart, renderEnd]);

  const getSelectionLabel = useCallback((): string => {
    if (!selection) return l10n.t('visible rows');
    const { minRow, maxRow, minCol, maxCol } = selectionBounds(selection);
    const rowCount = maxRow - minRow + 1;
    const colCount = maxCol - minCol + 1;
    if (rowCount === 1 && colCount === 1) return l10n.t('cell');
    if (colCount === columns.length) return rowCount > 1 ? l10n.t('{0} rows', rowCount) : l10n.t('1 row');
    return l10n.t('{0}×{1} cells', rowCount, colCount);
  }, [selection, columns.length]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!tableWrapperRef.current?.contains(document.activeElement) && document.activeElement !== document.body) return;
      if ((e.metaKey || e.ctrlKey) && e.key === 'c') {
        const textSelection = window.getSelection();
        if (textSelection && textSelection.toString().length > 0) return;
        e.preventDefault();
        copyToClipboard(getSelectionText(), getSelectionLabel());
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'a') {
        e.preventDefault();
        selectAll();
      }
      // Go to column. With several results on the page, only the grid
      // that has the focus opens it.
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f') {
        const focusedHere = tableWrapperRef.current?.contains(document.activeElement);
        if (focusedHere || !(totalStatements && totalStatements > 1)) {
          e.preventDefault();
          setShowGoToColumn(true);
        }
      }
      if (e.key === 'Escape') setSelection(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [getSelectionText, getSelectionLabel, copyToClipboard, selectAll, totalStatements]);

  // VS Code's right-click "Copy" (and Edit > Copy) fires a DOM copy event.
  // Cells are not text-selectable, so without this nothing gets copied.
  useEffect(() => {
    const handleCopy = (e: ClipboardEvent) => {
      const active = document.activeElement;
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return;
      const textSelection = window.getSelection();
      if (textSelection && textSelection.toString().length > 0) return;
      if (!selection || !e.clipboardData) return;
      e.preventDefault();
      e.clipboardData.setData('text/plain', getSelectionText());
      toast.show(l10n.t("Copied {0}", getSelectionLabel()));
    };
    document.addEventListener('copy', handleCopy);
    return () => document.removeEventListener('copy', handleCopy);
  }, [selection, getSelectionText, getSelectionLabel, toast]);

  // "Copy" from the grid's context menu (f4dataprqt.results.copySelection).
  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === 'copySelection') {
        copyToClipboard(getSelectionText(), getSelectionLabel());
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [getSelectionText, getSelectionLabel, copyToClipboard]);

  // Right-clicking a cell outside the selection selects it, so the context
  // menu's Copy applies to the cell under the cursor.
  const handleCellContextMenu = useCallback((rowIdx: number, colIdx: number) => {
    if (!isCellSelected(rowIdx, colIdx)) {
      setSelection({ start: { row: rowIdx, col: colIdx }, end: { row: rowIdx, col: colIdx } });
    }
  }, [isCellSelected]);

  const selectionInfo = useMemo(() => {
    if (!selection) return null;
    const { minRow, maxRow, minCol, maxCol } = selectionBounds(selection);
    const rowCount = maxRow - minRow + 1;
    const colCount = maxCol - minCol + 1;
    if (rowCount === 1 && colCount === 1) return null;
    return `${rowCount}×${colCount}`;
  }, [selection]);

  // Build full SQL with original query + filters + sort
  const fullSql = useMemo(() => {
    const whereClause = filtersToWhereClause(filterState.filters);
    const hasFilters = whereClause.length > 0 && !filterState.isPaused;
    const hasSort = sort.column !== null;
    if (!hasFilters && !hasSort) return sql;
    const parts: string[] = [];
    parts.push('SELECT * FROM (');
    parts.push('  ' + sql.trim().replace(/;?\s*$/, '').split('\n').join('\n  '));
    parts.push(') AS _query');
    if (hasFilters) parts.push(`WHERE ${whereClause}`);
    if (hasSort) parts.push(`ORDER BY "${sort.column}" ${sort.direction?.toUpperCase() || 'ASC'}`);
    return parts.join('\n');
  }, [sql, filterState, sort]);

  const statementLabel = totalStatements !== undefined && statementIndex !== undefined
    ? `Query ${statementIndex + 1} of ${totalStatements}`
    : null;

  // --------------------------------------------------------------------------
  // Build the visible row list (for rendering).
  // --------------------------------------------------------------------------
  const visibleRows = useMemo(() => {
    const out: { index: number; row: Record<string, unknown> | null }[] = [];
    for (let i = renderStart; i < renderEnd; i++) {
      out.push({ index: i, row: lookupRow(i) });
    }
    return out;
  }, [renderStart, renderEnd, lookupRow]);

  // --------------------------------------------------------------------------
  // Column widths locked after the first page.
  //
  // The table sizes columns from the rows on screen, so with virtualized rows
  // they would shift while scrolling, sorting or filtering. Once the first
  // real rows are drawn, measure each column and keep that width for this
  // column set. A width the user sets by dragging takes precedence.
  // --------------------------------------------------------------------------
  // Font size, horizontal spacing and number format are part of the key: changing them
  // re-measures the columns.
  const columnsKey = useMemo(
    () => [gridFontSize, cellPaddingHorizontal, numberFormat, ...sourceColumns].join('\u0000'),
    [sourceColumns, gridFontSize, cellPaddingHorizontal, numberFormat]
  );
  const [autoWidths, setAutoWidths] = useState<{ key: string; widths: Record<string, number> } | null>(null);
  const hasRenderedRows = visibleRows.some((r) => r.row !== null);

  // Columns hidden at the first measure are measured when shown again;
  // the others keep their width.
  useLayoutEffect(() => {
    if (!hasRenderedRows) return;
    const known = autoWidths?.key === columnsKey ? autoWidths.widths : null;
    if (known && columns.every((c) => known[c] !== undefined)) return;
    const headerRow = headerRowRef.current;
    if (!headerRow) return;
    const headers = headerRow.querySelectorAll<HTMLTableCellElement>('th:not(.row-number-header)');
    if (headers.length !== columns.length) return;
    const widths: Record<string, number> = { ...(known ?? {}) };
    headers.forEach((th, idx) => {
      if (widths[columns[idx]] === undefined) {
        widths[columns[idx]] = Math.ceil(th.getBoundingClientRect().width);
      }
    });
    setAutoWidths({ key: columnsKey, widths });
  }, [autoWidths, columnsKey, columns, hasRenderedRows]);

  const widthStyle = (width: number | undefined): React.CSSProperties | undefined =>
    width ? { width, minWidth: width, maxWidth: width } : undefined;
  const getColumnWidth = (col: string): number | undefined =>
    columnWidths[col] ?? (autoWidths?.key === columnsKey ? autoWidths.widths[col] : undefined);

  // --------------------------------------------------------------------------
  // Collapsed view (collapsible mode)
  // --------------------------------------------------------------------------
  if (isCollapsible && !isExpanded) {
    return (
      <div className="results-container collapsed" onClick={onToggleExpand}>
        <div className="query-header collapsed">
          <span className="query-expand-icon">▶</span>
          {statementLabel && <span className="query-label">{statementLabel}</span>}
          <code className="query-sql">
            <SqlPreview sql={sql} />
          </code>
          <span className="query-meta">
            {hasResults ? (
              <span className="query-rows">{l10n.t("{0} rows", totalRows.toLocaleString())}</span>
            ) : (
              <span className="query-success">{l10n.t("✓ success")}</span>
            )}
            <span className="query-time">{executionTime.toFixed(1)}ms</span>
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className={`results-container ${isCollapsible ? 'collapsible' : ''} ${!hasResults ? 'no-results' : ''}`}>
      <Toast message={toast.message} />

      {showGoToColumn && hasResults && filteredRowCount > 0 && (
        <GoToColumn
          columns={orderedColumns}
          typeOf={(c) => typeOfColumn.get(c) ?? 'VARCHAR'}
          hiddenColumns={hiddenColumns}
          onChoose={goToColumn}
          onClose={closeGoToColumn}
        />
      )}
      {flashColumn && (
        // Flashes the chosen column's header and cells (+2: CSS counts from
        // 1, and the row numbers come first). Two animation names, so going
        // to another column restarts it.
        <style>{`.results-grid[data-grid-id="${gridId}"] tr > :nth-child(${flashColumn.index + 2}) { animation: goto-column-flash-${flashColumn.key % 2} 1.8s ease-out; }`}</style>
      )}

      {expandedCell && (
        <CellExpansionModal
          value={expandedCell.value}
          column={expandedCell.column}
          columnType={expandedCell.columnType}
          canEdit={editable && expandedCell.rowId !== null}
          isSaving={cellSave !== null}
          saveError={cellSaveError}
          onClose={() => {
            if (cellSave) return; // don't close while a save is in flight
            setExpandedCell(null);
            setCellSaveError(null);
          }}
          onCopy={(text) => copyToClipboard(text, 'cell')}
          onSave={handleCellSave}
        />
      )}

      {showColumnsPanel && (
        <ColumnsPanel
          columns={orderedColumns}
          onClose={() => { setShowColumnsPanel(false); setInitialExpandedColumn(null); }}
          onRequestStats={requestColumnStats}
          columnStats={columnStatsMap}
          loadingStats={loadingStatsColumn}
          statsError={statsError}
          width={columnsPanelWidth}
          onResize={setColumnsPanelWidth}
          initialExpandedColumn={initialExpandedColumn}
          columnSummaries={columnSummaries}
          loadingSummaries={loadingSummaries}
          summariesLoaded={summariesLoaded}
          onGenerateSummaries={requestColumnSummaries}
          columnTypes={orderedColumnTypes}
          onMoveColumn={moveColumn}
          hiddenColumns={hiddenColumns}
          onToggleColumnVisibility={toggleColumnVisibility}
          onShowAllColumns={showAllColumns}
          onSetColumnsHidden={setManyColumnsHidden}
          numberFormat={numberFormat}
          rawNumberColumns={rawNumberColumns}
          onToggleRawNumbers={toggleRawNumbers}
          cross={cross}
          isColumnOrderChanged={isColumnOrderChanged}
          onResetColumnOrder={resetColumnOrder}
        />
      )}

      {showSqlModal && (
        <SqlModal
          sql={sql}
          filteredSql={fullSql !== sql ? fullSql : undefined}
          onClose={() => setShowSqlModal(false)}
          onCopy={(text) => copyToClipboard(text, 'SQL')}
          onOpenInEditor={handleOpenInEditor}
        />
      )}

      {/* Query header */}
      <div className="query-header">
        {isCollapsible && (
          <span className="query-expand-icon" onClick={onToggleExpand} title={l10n.t("Collapse")}>▼</span>
        )}
        {statementLabel && <span className="query-label">{statementLabel}</span>}
        <code className="query-sql" onClick={() => setShowSqlModal(true)} title={l10n.t("Click to view full SQL")}>
          <SqlPreview sql={sql} />
        </code>
        <span className="query-meta">
          {hasResults ? (
            <span className="query-rows">{l10n.t("{0} rows", totalRows.toLocaleString())}</span>
          ) : (
            <span className="query-success">{l10n.t("✓ success")}</span>
          )}
          <span className="query-time">{executionTime.toFixed(1)}ms</span>
          <button
            className={`refresh-btn ${isRefreshing ? 'refreshing' : ''}`}
            onClick={(e) => { e.stopPropagation(); handleRefresh(); }}
            disabled={isRefreshing}
            title={l10n.t("Re-run original query")}
          >
            <RefreshCw size={13} />
          </button>
        </span>
      </div>

      {/* Stats bar */}
      {hasResults && (
        <div className="stats-bar">
          <div className="stat">
            <span className="stat-label">{l10n.t("rows")}</span>
            <span className="stat-value">
              {filteredRowCount < totalRows
                ? <>{filteredRowCount.toLocaleString()} <span className="stat-total">/ {totalRows.toLocaleString()}</span></>
                : totalRows.toLocaleString()
              }
            </span>
          </div>
          <button
            className={`stat stat-clickable ${showColumnsPanel ? 'active' : ''}`}
            data-columns-panel-toggle
            onClick={() => setShowColumnsPanel(!showColumnsPanel)}
            title={hiddenCount > 0 ? l10n.t("Toggle columns panel ({0} hidden)", hiddenCount) : l10n.t("Toggle columns panel")}
          >
            <span className="stat-label">{l10n.t("cols")}</span>
            <span className="stat-value">
              {hiddenCount > 0
                ? <>{columns.length} <span className="stat-total">/ {sourceColumns.length}</span></>
                : columns.length}
            </span>
          </button>
          {sort.column && (
            <div className="stat">
              <span className="stat-label">{l10n.t("sort")}</span>
              <span className="stat-value">{sort.column} {sort.direction === 'asc' ? '↑' : '↓'}</span>
            </div>
          )}
          {isColumnOrderChanged && (
            <button
              className="stat stat-clickable column-order-stat"
              onClick={resetColumnOrder}
              title={l10n.t("Columns were moved. Click to restore the original order")}
            >
              <span className="stat-label">{l10n.t("order")}</span>
              <span className="stat-value">{l10n.t("modified")}</span>
              <RotateCcw size={11} />
            </button>
          )}
          {selectionInfo && (
            <div className="stat">
              <span className="stat-label">{l10n.t("selected")}</span>
              <span className="stat-value">{selectionInfo}</span>
            </div>
          )}
          {/* Last, pushed to the right end of the bar. */}
          {filteredRowCount > 0 && (
            <button
              className="stat stat-clickable goto-column-toggle"
              onClick={() => setShowGoToColumn(true)}
              title={l10n.t("Go to column ({0})", navigator.platform.toLowerCase().includes('mac') ? '⌘F' : 'Ctrl+F')}
              aria-label={l10n.t("Go to column")}
            >
              <LocateFixed size={12} />
              <span className="stat-label">{l10n.t("go to column")}</span>
            </button>
          )}
        </div>
      )}

      {/* Filter bar */}
      {hasResults && totalRows > 0 && (
        <FilterBar
          filterState={filterState}
          onRemoveFilter={handleRemoveFilter}
          onClearAll={handleClearFilters}
          onTogglePause={handleTogglePause}
          onAddFilter={() => {
            if (columns.length > 0 && tableWrapperRef.current) {
              const firstHeader = tableWrapperRef.current.querySelector('th:not(.row-number-header)');
              if (firstHeader) {
                const rect = firstHeader.getBoundingClientRect();
                const tableRect = tableWrapperRef.current.getBoundingClientRect();
                setFilterPopover({
                  column: columns[0],
                  columnType: columnTypes[0] || 'VARCHAR',
                  position: { top: rect.bottom - tableRect.top + 4, left: rect.left - tableRect.left },
                });
                setLoadingDistinct(true);
                getVscodeApi()?.postMessage({ type: 'requestDistinctValues', cacheId, column: columns[0] });
              }
            }
          }}
        />
      )}

      {/* Results table or empty state */}
      {!hasResults ? (
        <div className="empty-state">
          <span className="empty-icon">✓</span>
          <span>{l10n.t("Statement executed successfully")}</span>
        </div>
      ) : filteredRowCount === 0 ? (
        <div className="empty-results">
          <div className="table-wrapper">
            <table className={gridFontSize ? 'results-grid custom-font' : 'results-grid'} style={gridStyle}>
              <thead>
                <tr>
                  <RowNumberHeader width={rowNumberWidth} onResize={handleRowNumberResize} />
                  {columns.map((col, idx) => (
                    <th key={idx}>
                      <div className="th-content">
                        <span className="col-name">{col}</span>
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td colSpan={columns.length + 1} className="empty-row-message">
                    {totalRows === 0 ? l10n.t("0 rows returned") : l10n.t("0 rows match the current filters")}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div
          className="table-wrapper"
          ref={tableWrapperRef}
          tabIndex={0}
          data-vscode-context={GRID_CONTEXT_MENU}
        >
          {filterPopover && (
            <ColumnFilterPopover
              column={filterPopover.column}
              columnType={filterPopover.columnType}
              columns={columns.map((col, idx) => ({ name: col, type: columnTypes[idx] }))}
              distinctValues={distinctValues}
              cardinality={columnCardinality}
              isLoading={loadingDistinct}
              onClose={() => setFilterPopover(null)}
              onApply={handleAddFilter}
              onColumnChange={(newCol, newType) => {
                setFilterPopover((prev) => prev ? { ...prev, column: newCol, columnType: newType } : null);
                setDistinctValues([]);
                setColumnCardinality(0);
                setLoadingDistinct(true);
                getVscodeApi()?.postMessage({ type: 'requestDistinctValues', cacheId, column: newCol });
              }}
              position={filterPopover.position}
            />
          )}

          <table className={gridFontSize ? 'results-grid custom-font' : 'results-grid'} style={gridStyle} data-grid-id={gridId}>
            <thead>
              <tr ref={headerRowRef}>
                <RowNumberHeader width={rowNumberWidth} onResize={handleRowNumberResize} />
                {columns.map((col, idx) => {
                  const hasFilter = filterState.filters.some((f) => f.column === col);
                  return (
                    <ResizableHeader
                      key={col}
                      column={col}
                      isDragged={draggedColumn === col}
                      dropSide={dropTarget?.column === col ? dropTarget.side : null}
                      onDragStart={() => {
                        draggedColumnRef.current = col;
                        setDraggedColumn(col);
                      }}
                      onDragOverSide={(side) => {
                        const dragged = draggedColumnRef.current;
                        if (!dragged) return false;
                        if (dropTarget?.column !== col || dropTarget.side !== side) {
                          setDropTarget(dragged === col ? null : { column: col, side });
                        }
                        return true;
                      }}
                      onDrop={(side) => {
                        const dragged = draggedColumnRef.current;
                        if (dragged) moveColumn(dragged, col, side);
                        endColumnDrag();
                      }}
                      onDragEnd={endColumnDrag}
                      width={getColumnWidth(col)}
                      isSorted={sort.column === col}
                      sortDirection={sort.column === col ? sort.direction : null}
                      isSelected={isColumnSelected(idx)}
                      hasFilter={hasFilter}
                      onSort={() => handleSort(col)}
                      onResize={(width) => handleColumnResize(col, width)}
                      onSelect={(e) => handleColumnSelect(idx, e)}
                      hasStats={!!columnStatsMap[col]}
                      onOpenStats={() => openColumnStats(col)}
                      onOpenFilter={(e) => handleOpenFilterPopover(col, columnTypes[idx], e)}
                    />
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {topSpacerHeight > 0 && (
                <tr aria-hidden className="virt-spacer">
                  <td colSpan={columns.length + 1} style={{ height: topSpacerHeight }} />
                </tr>
              )}
              {visibleRows.map(({ index, row }, sliceIdx) => {
                const isFirst = sliceIdx === 0;
                const rowSel = isRowSelected(index);
                if (!row) {
                  return (
                    <tr
                      key={index}
                      ref={isFirst ? firstRenderedRowRef : null}
                      className="virt-row virt-row-loading"
                    >
                      <td className="row-number" style={rowNumberStyle}>{(index + 1).toLocaleString()}</td>
                      {columns.map((col, colIdx) => (
                        <td key={colIdx} className="cell-loading" style={widthStyle(getColumnWidth(col))}>
                          <span className="cell-skeleton" />
                        </td>
                      ))}
                    </tr>
                  );
                }
                return (
                  <tr
                    key={index}
                    ref={isFirst ? firstRenderedRowRef : null}
                    className={`virt-row ${rowSel ? 'row-selected' : ''}`}
                  >
                    <td
                      className="row-number"
                      style={rowNumberStyle}
                      onClick={(e) => handleRowSelect(index, e)}
                    >
                      {(index + 1).toLocaleString()}
                    </td>
                    {columns.map((col, colIdx) => (
                      <td
                        key={colIdx}
                        className={isCellSelected(index, colIdx) ? 'selected' : ''}
                        style={widthStyle(getColumnWidth(col))}
                        onClick={(e) => handleCellClick(index, colIdx, e)}
                        onDoubleClick={() => handleCellDoubleClick(index, colIdx)}
                        onContextMenu={() => handleCellContextMenu(index, colIdx)}
                      >
                        <CellValue value={row[col]} type={columnTypes[colIdx]} numberFormat={rawNumberColumns.has(col) ? 'raw' : numberFormat} />
                      </td>
                    ))}
                  </tr>
                );
              })}
              {bottomSpacerHeight > 0 && (
                <tr aria-hidden className="virt-spacer">
                  <td colSpan={columns.length + 1} style={{ height: bottomSpacerHeight }} />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Footer (no pagination — infinite virtualized scroll) */}
      {hasResults && filteredRowCount > 0 && (
        <div className="results-footer">
          <div className="footer-actions">
            <IconButton
              icon={<Copy size={14} />}
              tooltip={l10n.t("Copy table (up to {0} rows)", maxCopyRows.toLocaleString())}
              onClick={copyFullTable}
              disabled={copyLoading}
              tooltipPosition="top"
            />
            <PopoverMenu trigger={
              <IconButton icon={<Download size={14} />} tooltip={l10n.t("Export to file")}>
                <ChevronDown size={12} />
              </IconButton>
            }>
              <button onClick={() => handleExport('csv')}>CSV</button>
              <button onClick={() => handleExport('parquet')}>Parquet</button>
              <button onClick={() => handleExport('json')}>JSON</button>
              <button onClick={() => handleExport('jsonl')}>JSONL</button>
            </PopoverMenu>
            <PopoverMenu trigger={
              <IconButton icon={<ExternalLink size={14} />} tooltip={l10n.t("Open in new tab (up to {0} rows)", maxCopyRows.toLocaleString())}>
                <ChevronDown size={12} />
              </IconButton>
            }>
              <button onClick={() => handleExport('csv-tab')}>CSV</button>
              <button onClick={() => handleExport('json-tab')}>JSON</button>
            </PopoverMenu>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================================================================
// HELPER COMPONENTS
// ============================================================================

/**
 * Resize-handle drag logic shared by ResizableHeader and RowNumberHeader.
 * Returns the mousedown handler to wire on the handle element.
 */
function useResizeHandle(
  thRef: React.RefObject<HTMLTableCellElement | null>,
  onResize: (width: number) => void,
  onResizingChange?: (resizing: boolean) => void
) {
  return useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startWidth = thRef.current?.offsetWidth || 100;
      const handleMouseMove = (ev: MouseEvent) => {
        const delta = ev.clientX - startX;
        onResize(startWidth + delta);
      };
      const handleMouseUp = () => {
        onResizingChange?.(false);
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      };
      onResizingChange?.(true);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
    },
    [thRef, onResize, onResizingChange]
  );
}

interface RowNumberHeaderProps {
  width: number;
  onResize: (width: number) => void;
}

function RowNumberHeader({ width, onResize }: RowNumberHeaderProps) {
  const thRef = useRef<HTMLTableCellElement>(null);
  const handleMouseDown = useResizeHandle(thRef, onResize);
  return (
    <th
      ref={thRef}
      className="row-number-header"
      style={{ width, minWidth: width, maxWidth: width }}
    >
      #
      <div className="resize-handle" onMouseDown={handleMouseDown} />
    </th>
  );
}

interface ResizableHeaderProps {
  column: string;
  width: number | undefined;
  isSorted: boolean;
  sortDirection: 'asc' | 'desc' | null;
  isSelected: boolean;
  hasFilter?: boolean;
  onSort: () => void;
  onResize: (width: number) => void;
  onSelect: (e: React.MouseEvent) => void;
  hasStats: boolean;
  onOpenStats: () => void;
  onOpenFilter?: (e: React.MouseEvent) => void;
  /** This column is being dragged. */
  isDragged: boolean;
  /** A dragged column would land before or after this one. */
  dropSide: DropSide | null;
  onDragStart: () => void;
  /** Returns false when no column is being dragged (e.g. a file). */
  onDragOverSide: (side: DropSide) => boolean;
  onDrop: (side: DropSide) => void;
  onDragEnd: () => void;
}

/** Left or right half of the header under the cursor. */
function sideOf(e: React.DragEvent<HTMLElement>): DropSide {
  const rect = e.currentTarget.getBoundingClientRect();
  return e.clientX < rect.left + rect.width / 2 ? 'before' : 'after';
}

function ResizableHeader({ column, width, isSorted, sortDirection, isSelected, hasFilter, onSort, onResize, onSelect, hasStats, onOpenStats, onOpenFilter, isDragged, dropSide, onDragStart, onDragOverSide, onDrop, onDragEnd }: ResizableHeaderProps) {
  const thRef = useRef<HTMLTableCellElement>(null);
  const [isResizing, setIsResizing] = useState(false);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = thRef.current?.offsetWidth || 100;
    const handleMouseMove = (e: MouseEvent) => {
      const delta = e.clientX - startX;
      onResize(startWidth + delta);
    };
    const handleMouseUp = () => {
      setIsResizing(false);
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
    setIsResizing(true);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  }, [onResize]);

  return (
    <th
      ref={thRef}
      className={`${isSorted ? 'sorted' : ''} ${isResizing ? 'resizing' : ''} ${isSelected ? 'col-selected' : ''} ${hasFilter ? 'has-filter' : ''} ${isDragged ? 'col-dragging' : ''} ${dropSide ? `drop-${dropSide}` : ''}`}
      style={width ? { width, minWidth: width, maxWidth: width } : undefined}
      // Drag the header to move the column. The resize handle cancels its
      // mousedown, so resizing never starts a drag.
      draggable={!isResizing}
      title={l10n.t("Drag to move the column")}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData(COLUMN_DRAG_TYPE, column);
        onDragStart();
      }}
      onDragOver={(e) => {
        if (onDragOverSide(sideOf(e))) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        onDrop(sideOf(e));
      }}
      onDragEnd={onDragEnd}
    >
      <div className="th-content">
        <span className="col-name" onClick={onSelect} title={l10n.t("Click to select the column")}>{column}</span>
        <div className="th-actions">
          <CopyButton text={column} title={l10n.t("Copy \"{0}\"", column)} className="th-copy-btn" size={12} />
          {onOpenFilter && (
            <button
              className={`header-icon-btn filter-btn ${hasFilter ? 'active' : ''}`}
              onClick={(e) => { e.stopPropagation(); onOpenFilter(e); }}
              title={l10n.t("Filter by {0}", column)}
            >
              <Filter size={12} />
            </button>
          )}
          <button className="header-icon-btn stats-btn" onClick={(e) => { e.stopPropagation(); onOpenStats(); }} title={hasStats ? l10n.t("View stats for {0}", column) : l10n.t("Generate stats for {0}", column)}>
            <BarChart2 size={12} />
          </button>
          <button className={`header-icon-btn sort-btn ${isSorted ? 'active' : ''}`} onClick={(e) => { e.stopPropagation(); onSort(); }} title={l10n.t("Sort by {0}", column)}>
            {isSorted ? (sortDirection === 'asc' ? <ArrowUp size={12} /> : <ArrowDown size={12} />) : <ChevronsUpDown size={12} />}
          </button>
        </div>
      </div>
      <div className="resize-handle" onMouseDown={handleMouseDown} />
    </th>
  );
}

// Cell Expansion Modal
interface CellExpansionModalProps {
  value: unknown;
  column: string;
  columnType?: string;
  /** When true, the modal becomes an editor with a Save button. */
  canEdit?: boolean;
  /** True while the host is processing the save (Save button shows a spinner). */
  isSaving?: boolean;
  /** Last save error from the host; cleared by editing the value again. */
  saveError?: string | null;
  onClose: () => void;
  onCopy: (text: string) => void;
  /** Persist the new value. `null` represents NULL (empty input). */
  onSave?: (newValue: string | null) => void;
}

function CellExpansionModal({
  value,
  column,
  columnType,
  canEdit = false,
  isSaving = false,
  saveError = null,
  onClose,
  onCopy,
  onSave,
}: CellExpansionModalProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // The original value rendered as a string. NULL is shown as the empty
  // string while editing (so the user can clear a cell to NULL by emptying
  // it and saving), but as the literal "NULL" when read-only.
  const isNull = value === null || value === undefined;
  const isJson = typeof value === 'object' && value !== null;

  const displayText = useMemo(() => {
    if (isNull) return 'NULL';
    if (isJson) {
      try { return JSON.stringify(value, null, 2); } catch { return String(value); }
    }
    return String(value);
  }, [value, isNull, isJson]);

  const initialDraft = useMemo(() => {
    if (isNull) return '';
    if (isJson) {
      try { return JSON.stringify(value, null, 2); } catch { return String(value); }
    }
    return String(value);
  }, [value, isNull, isJson]);

  const [draft, setDraft] = useState(initialDraft);
  // Reset the draft when the underlying cell changes (e.g., user opens a different cell).
  useEffect(() => { setDraft(initialDraft); }, [initialDraft]);

  // Complex types (LIST, STRUCT, MAP) — TRY_CAST won't reliably reverse the
  // JSON representation, so editing them in v1 is opt-out.
  const isComplexType = !!columnType && /^(LIST|STRUCT|MAP|UNION)/i.test(columnType.trim());
  const editable = canEdit && !!onSave && !isComplexType;
  const isDirty = editable && draft !== initialDraft;

  useEffect(() => {
    if (!isJson) {
      textareaRef.current?.focus();
      if (!editable) textareaRef.current?.select();
    }
  }, [isJson, editable]);

  const handleSave = useCallback(() => {
    if (!editable || !onSave || !isDirty || isSaving) return;
    // Empty draft => NULL; otherwise pass the raw string for server-side cast.
    onSave(draft === '' ? null : draft);
  }, [editable, onSave, isDirty, isSaving, draft]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (editable && (e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      handleSave();
    }
  }, [editable, handleSave]);

  const title = (
    <>
      <span className="modal-column">{column}</span>
      {columnType && <span className="modal-type">{columnType}</span>}
    </>
  );

  const hint = isSaving
    ? l10n.t("Saving…")
    : !editable && canEdit && isComplexType
    ? l10n.t("Editing {0} cells is not supported yet — read-only.", columnType ?? 'LIST/STRUCT/MAP')
    : !canEdit
    ? l10n.t("Read-only — editing is off, the file format does not support write-back, or this is a derived/limited result.")
    : l10n.t("Edit and press ⌘↵ to save · Esc to close");

  // Custom modal action: Save button (only when editable).
  const actions = editable
    ? [{
        icon: isSaving ? <span className="cell-modal-spinner" /> : <Save size={14} />,
        label: isSaving ? l10n.t("Saving…") : (isDirty ? l10n.t("Save (⌘↵)") : l10n.t("Save")),
        onClick: handleSave,
      }]
    : undefined;

  return (
    <Modal
      title={title}
      onClose={onClose}
      onCopy={() => onCopy(editable ? draft : displayText)}
      hint={hint}
      size={l10n.t("{0} chars", (editable ? draft : displayText).length.toLocaleString())}
      actions={actions}
    >
      {editable ? (
        <textarea
          ref={textareaRef}
          className="modal-content modal-cell-editor"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          spellCheck={false}
          disabled={isSaving}
          placeholder={l10n.t("(empty = NULL)")}
        />
      ) : isJson ? (
        <pre className="modal-content modal-json"><JsonSyntaxHighlight json={displayText} /></pre>
      ) : (
        <textarea
          ref={textareaRef}
          className="modal-content"
          value={displayText}
          readOnly
          spellCheck={false}
        />
      )}
      {saveError && (
        <div className="cell-modal-error">
          <span className="cell-modal-error-icon">⚠</span>
          <span>{saveError}</span>
        </div>
      )}
    </Modal>
  );
}
