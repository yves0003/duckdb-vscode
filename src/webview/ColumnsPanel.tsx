import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import type { ColumnStats, ColumnSummary } from './types';
import { Fzf, FzfResultItem } from 'fzf';
import { Tooltip } from './ui/Tooltip';
import { ColumnDetails } from './ui/ColumnDetails';
import { Toggle } from './ui/Toggle';
import { IconButton } from './ui/IconButton';
import { FuzzyHighlight, EMPTY_POSITIONS } from './ui/FuzzyHighlight';
import { CopyButton } from './ui/CopyButton';
import { formatCount, formatPercent, displayLang } from './utils/format';
import { 
  X, ChevronRight, ChevronDown, Search, BarChart2, GripVertical, Eye, EyeOff,
  ArrowUp, ArrowDown, ChevronsUpDown,
} from 'lucide-react';
import { getTypeIcon } from './utils/typeIcons';
import './styles.css';
import { l10n } from './l10n';
import { COLUMN_DRAG_TYPE, setColumnsHidden, type DropSide } from './utils/columnOrder';
import type { NumberFormat } from './gridSettings';
import { useCrossableColumns, crossPropsFor, type CrossCountsState } from './useCrossCounts';
import type { CrossProps } from './ui/CrossCounts';
import { isNumericType } from './utils/numberFormat';

// Sort options for columns
type SortOption = 'default' | 'name-asc' | 'name-desc' | 'unique-asc' | 'unique-desc' | 'null-asc' | 'null-desc';

interface ColumnsPanelProps {
  columns: string[];
  onClose: () => void;
  onRequestStats: (columnName: string) => void;
  columnStats: Record<string, ColumnStats | null>;
  loadingStats: string | null;
  statsError: string | null;
  width: number;
  onResize: (width: number) => void;
  initialExpandedColumn?: string | null;
  columnSummaries: ColumnSummary[];
  loadingSummaries: boolean;
  summariesLoaded: boolean;
  onGenerateSummaries: () => void;
  /** In the grid's display order, like `columns`. */
  columnTypes: string[];
  /** Moves a column of the grid (drag in this list). */
  onMoveColumn: (column: string, target: string, side: DropSide) => void;
  isColumnOrderChanged: boolean;
  onResetColumnOrder: () => void;
  /** Columns hidden from the grid (still listed here, dimmed). */
  hiddenColumns: ReadonlySet<string>;
  onToggleColumnVisibility: (column: string) => void;
  onShowAllColumns: () => void;
  /** Hides or shows these columns at once (one always stays shown). */
  onSetColumnsHidden: (columns: string[], hide: boolean) => void;
  /** The fileViewer.numberFormat setting. */
  numberFormat: NumberFormat;
  /** Numeric columns shown without thousands separators. */
  rawNumberColumns: ReadonlySet<string>;
  onToggleRawNumbers: (column: string) => void;
  /** "Cross with": crossed column per column, and the counts computed so far. */
  cross: CrossCountsState;
}

export function ColumnsPanel({
  columns,
  onClose,
  onRequestStats,
  columnStats,
  loadingStats,
  statsError,
  width,
  onResize,
  initialExpandedColumn,
  columnSummaries: loadedSummaries,
  loadingSummaries,
  summariesLoaded,
  onGenerateSummaries,
  columnTypes,
  onMoveColumn,
  isColumnOrderChanged,
  onResetColumnOrder,
  hiddenColumns,
  onToggleColumnVisibility,
  onShowAllColumns,
  onSetColumnsHidden,
  numberFormat,
  rawNumberColumns,
  onToggleRawNumbers,
  cross,
}: ColumnsPanelProps) {
  // Until the user generates stats (or if SUMMARIZE failed), list columns
  // with their declared types only — Unique / Null % stay blank.
  const hasSummaries = summariesLoaded && loadedSummaries.length > 0;
  const columnSummaries = useMemo<ColumnSummary[]>(
    () => hasSummaries
      ? orderSummaries(loadedSummaries, columns)
      : columns.map((name, i) => ({
          name,
          distinctCount: 0,
          nullPercent: 0,
          inferredType: columnTypes[i] || 'VARCHAR',
        })),
    [hasSummaries, loadedSummaries, columns, columnTypes]
  );
  const [expandedColumn, setExpandedColumn] = useState<string | null>(initialExpandedColumn ?? null);
  const [hideNullColumns, setHideNullColumns] = useState(false);
  const [sortOption, setSortOption] = useState<SortOption>('default');
  const [filterText, setFilterText] = useState('');

  // Rows can be dragged to move grid columns only while the list shows the
  // grid's order (no sort, no search).
  const canReorder = sortOption === 'default' && !filterText.trim();
  const draggedRef = useRef<string | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ column: string; side: DropSide } | null>(null);
  const endDrag = () => {
    draggedRef.current = null;
    setDragged(null);
    setDropTarget(null);
  };
  
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  // Close on a click outside the panel, except on a column's stats icon
  // (which shows that column's stats instead) or on the "cols" button
  // (which toggles the panel itself).
  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const target = e.target as Element | null;
      if (!target || panelRef.current?.contains(target)) return;
      if (target.closest('.stats-btn, [data-columns-panel-toggle]')) return;
      onCloseRef.current();
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, []);

  // Update expanded column when initialExpandedColumn changes (stats icon in
  // a grid header). Clear the search so the column is in the list.
  useEffect(() => {
    if (initialExpandedColumn) {
      setFilterText('');
      setExpandedColumn(initialExpandedColumn);
    }
  }, [initialExpandedColumn]);

  // Opened from the "cols" button: focus the search so the user can type a
  // column name straight away.
  useEffect(() => {
    if (!initialExpandedColumn) searchInputRef.current?.focus();
  }, []); // Only on mount.

  // Bring the expanded column to the top of the list, so its stats are
  // visible without scrolling through the other columns.
  useEffect(() => {
    const list = listRef.current;
    if (!expandedColumn || !list) return;
    const row = Array.from(list.querySelectorAll<HTMLElement>('.column-row'))
      .find((el) => el.dataset.columnName === expandedColumn);
    if (!row) return;
    // Scroll only the list, not the page around it.
    list.scrollTop += row.getBoundingClientRect().top - list.getBoundingClientRect().top;
  }, [expandedColumn]);
  const [isResizing, setIsResizing] = useState(false);
  const startXRef = useRef(0);
  const startWidthRef = useRef(width);

  // Fuzzy search with fzf
  const fzfInstance = useMemo(
    () => new Fzf(columnSummaries, { selector: (s) => s.name }),
    [columnSummaries]
  );

  // Map of column name -> matched character positions (for highlighting)
  const [filteredAndSortedSummaries, fuzzyPositions] = useMemo(() => {
    let result: ColumnSummary[];
    const positions = new Map<string, Set<number>>();

    if (filterText.trim()) {
      const entries: FzfResultItem<ColumnSummary>[] = fzfInstance.find(filterText);
      result = entries.map(e => {
        positions.set(e.item.name, e.positions);
        return e.item;
      });
    } else {
      result = [...columnSummaries];
    }

    // Filter out entirely null columns if enabled
    if (hideNullColumns) {
      result = result.filter(s => s.nullPercent < 100);
    }

    // Apply manual sort only when not fuzzy-filtering (fzf provides its own ranking)
    if (!filterText.trim()) {
      switch (sortOption) {
        case 'name-asc':
          result.sort((a, b) => a.name.localeCompare(b.name));
          break;
        case 'name-desc':
          result.sort((a, b) => b.name.localeCompare(a.name));
          break;
        case 'unique-asc':
          result.sort((a, b) => a.distinctCount - b.distinctCount);
          break;
        case 'unique-desc':
          result.sort((a, b) => b.distinctCount - a.distinctCount);
          break;
        case 'null-asc':
          result.sort((a, b) => a.nullPercent - b.nullPercent);
          break;
        case 'null-desc':
          result.sort((a, b) => b.nullPercent - a.nullPercent);
          break;
        // 'default' keeps original order
      }
    }

    return [result, positions] as const;
  }, [columnSummaries, fzfInstance, hideNullColumns, sortOption, filterText]);

  // Check if any columns are 100% null (empty)
  const emptyColumns = columnSummaries.filter(s => s.nullPercent >= 100);
  const hasEmptyColumns = emptyColumns.length > 0;
  
  // Count hidden columns
  const hiddenCount = hideNullColumns ? emptyColumns.length : 0;

  // All column names as newline-separated string (for "copy all" button)
  const allColumnNamesText = useMemo(
    () => filteredAndSortedSummaries.map(s => s.name).join('\n'),
    [filteredAndSortedSummaries]
  );

  // Handle resize drag
  const handleMouseMove = useCallback((e: MouseEvent) => {
    if (!isResizing) return;
    const delta = startXRef.current - e.clientX;
    // Min 280, max 50% of window width (capped at 800)
    const maxWidth = Math.min(800, Math.floor(window.innerWidth * 0.5));
    const newWidth = Math.max(280, Math.min(maxWidth, startWidthRef.current + delta));
    onResize(newWidth);
  }, [isResizing, onResize]);

  const handleMouseUp = useCallback(() => {
    setIsResizing(false);
  }, []);

  useEffect(() => {
    if (isResizing) {
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    }
    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isResizing, handleMouseMove, handleMouseUp]);

  const startResize = (e: React.MouseEvent) => {
    e.preventDefault();
    startXRef.current = e.clientX;
    startWidthRef.current = width;
    setIsResizing(true);
  };

  // Column summaries come from server (full dataset stats)

  const handleColumnClick = (columnName: string) => {
    if (expandedColumn === columnName) {
      setExpandedColumn(null);
    } else {
      setExpandedColumn(columnName);
      // Request detailed stats if not already loaded
      if (!columnStats[columnName]) {
        onRequestStats(columnName);
      }
    }
  };

  // Enter in the search: show the stats of the best match.
  // Escape: clear the search, or close the panel when it is already empty.
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      const first = filteredAndSortedSummaries[0];
      if (!first) return;
      e.preventDefault();
      setExpandedColumn(first.name);
      if (!columnStats[first.name]) onRequestStats(first.name);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (filterText) setFilterText('');
      else onClose();
    }
  };

  // "Cross with" of a column: its choice and the matching counts. Numeric
  // columns are left out unless fileViewer.crossNumericColumns is on.
  const isNumericColumn = useMemo(() => {
    const numeric = new Set(columns.filter((_, i) => isNumericType(columnTypes[i])));
    return (c: string) => numeric.has(c);
  }, [columns, columnTypes]);
  const crossableColumns = useCrossableColumns(columns, isNumericColumn);

  // Toggle sort when clicking a header: none -> desc -> asc -> none
  const handleHeaderSort = (column: 'name' | 'unique' | 'null') => {
    const ascKey = `${column}-asc` as SortOption;
    const descKey = `${column}-desc` as SortOption;
    
    if (sortOption === descKey) {
      setSortOption(ascKey);
    } else if (sortOption === ascKey) {
      setSortOption('default');
    } else {
      setSortOption(descKey);
    }
  };

  // Get sort indicator for a column
  // Sort icon of a title, as in the grid's headers: ⇅ (pale) until the
  // list is sorted by it, then ↑ or ↓.
  // Eye of the heading: hides the listed columns (all of them, or those
  // matching the search) while one is shown, and shows them again after.
  const listedColumns = useMemo(() => filteredAndSortedSummaries.map((s) => s.name), [filteredAndSortedSummaries]);
  // Hiding changes nothing when the only shown columns are the one kept
  // for the grid: the eye then shows them all again.
  const anyListedShown = useMemo(() => {
    if (!listedColumns.some((c) => !hiddenColumns.has(c))) return false;
    const afterHide = setColumnsHidden(hiddenColumns, listedColumns, true, columns);
    return afterHide.size !== hiddenColumns.size;
  }, [listedColumns, hiddenColumns, columns]);
  const isSearching = filterText.trim() !== '';
  const visibilityToggleTitle = anyListedShown
    ? isSearching
      ? l10n.t("Hide the {0} listed columns from the grid", listedColumns.length)
      : l10n.t("Hide all columns from the grid (the first one stays)")
    : isSearching
      ? l10n.t("Show the {0} listed columns in the grid", listedColumns.length)
      : l10n.t("Show all columns in the grid");

  const getSortIndicator = (column: 'name' | 'unique' | 'null') => {
    if (sortOption === `${column}-desc`) return <ArrowDown size={11} className="sort-icon" />;
    if (sortOption === `${column}-asc`) return <ArrowUp size={11} className="sort-icon" />;
    return <ChevronsUpDown size={11} className="sort-icon idle" />;
  };

  return (
    <div className="columns-panel" style={{ width }} ref={panelRef}>
      {/* Resize handle */}
      <div 
        className="columns-panel-resize-handle"
        onMouseDown={startResize}
      />
      <div className="panel-header columns-panel-header">
        <span className="columns-panel-title">
          {filteredAndSortedSummaries.length !== columnSummaries.length
            ? l10n.t("{0}/{1} Columns", filteredAndSortedSummaries.length, columnSummaries.length)
            : l10n.t("{0} Columns", columnSummaries.length)}
          <CopyButton
            text={allColumnNamesText}
            title={l10n.t("Copy all column names")}
            className="columns-copy-all-btn"
            size={14}
          />
          {hiddenCount > 0 && <span className="columns-hidden-count">{l10n.t("({0} hidden)", hiddenCount)}</span>}
        </span>
        <div className="columns-header-actions">
          {hiddenColumns.size > 0 && (
            <button
              className="columns-reset-order"
              onClick={onShowAllColumns}
              title={l10n.t("Show the {0} hidden columns in the grid", hiddenColumns.size)}
            >
              {l10n.t("Show all")}
            </button>
          )}
          {isColumnOrderChanged && (
            <button
              className="columns-reset-order"
              onClick={onResetColumnOrder}
              title={l10n.t("Restore the original column order")}
            >
              {l10n.t("Reset order")}
            </button>
          )}
          {hasEmptyColumns && (
            <Toggle
              checked={!hideNullColumns}
              onChange={(checked) => setHideNullColumns(!checked)}
              label={l10n.t("Empty")}
            />
          )}
          <IconButton icon={<X size={16} />} label={l10n.t("Close")} onClick={onClose} />
        </div>
      </div>
      
      {/* Search filter */}
      <div className="columns-search">
        <Search size={14} className="columns-search-icon" />
        <input
          type="text"
          ref={searchInputRef}
          className="input-base columns-search-input"
          placeholder={l10n.t("Filter columns...")}
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
          onKeyDown={handleSearchKeyDown}
          title={l10n.t("Type a column name, then press Enter to show its stats")}
        />
        {filterText && (
          <button 
            className="columns-search-clear"
            onClick={() => setFilterText('')}
            title={l10n.t("Clear filter")}
          >
            <X size={14} />
          </button>
        )}
      </div>

      {!summariesLoaded && !loadingSummaries && (
        <div className="columns-generate-stats">
          <button className="btn btn-generate-stats" onClick={onGenerateSummaries}>
            <BarChart2 size={12} />
            {l10n.t("Generate stats for all columns")}
          </button>
        </div>
      )}

      {/* Column list header */}
      <div className={`columns-list-header ${canReorder ? 'reorderable' : ''}`}>
        <span className="columns-list-header-type" title={l10n.t("Data type")}></span>
        <span 
          className={`columns-list-header-name sortable ${sortOption.startsWith('name') ? 'sorted' : ''}`}
          onClick={() => handleHeaderSort('name')}
          title={l10n.t("Sort by name")}
        >
          {l10n.t("Name")}{getSortIndicator('name')}
        </span>
        <span 
          className={`columns-list-header-unique sortable ${sortOption.startsWith('unique') ? 'sorted' : ''}`}
          onClick={() => handleHeaderSort('unique')}
          title={l10n.t("Sort by distinct count")}
        >
          {getSortIndicator('unique')}{l10n.t("Unique")}
        </span>
        <span 
          className={`columns-list-header-null sortable ${sortOption.startsWith('null') ? 'sorted' : ''}`}
          onClick={() => handleHeaderSort('null')}
          title={l10n.t("Sort by null percentage")}
        >
          {getSortIndicator('null')}{l10n.t("Null %")}
        </span>
        <button
          className={`columns-list-header-visibility ${anyListedShown ? '' : 'off'}`}
          onClick={() => onSetColumnsHidden(listedColumns, anyListedShown)}
          disabled={listedColumns.length === 0}
          title={visibilityToggleTitle}
          aria-label={visibilityToggleTitle}
        >
          {anyListedShown ? <Eye size={12} /> : <EyeOff size={12} />}
        </button>
        <span className="columns-list-header-expand"></span>
      </div>
      
      <div className="columns-panel-content" ref={listRef}>
        {loadingSummaries ? (
          <div className="columns-panel-loading">
            <div className="loading-spinner small" />
            <span>{l10n.t("Loading column summaries...")}</span>
          </div>
        ) : filteredAndSortedSummaries.map((summary) => (
          <ColumnRow
            key={summary.name}
            summary={summary}
            isExpanded={expandedColumn === summary.name}
            onClick={() => handleColumnClick(summary.name)}
            stats={columnStats[summary.name] ?? null}
            isLoading={loadingStats === summary.name}
            error={loadingStats === summary.name ? statsError : null}
            highlightPositions={fuzzyPositions.get(summary.name) ?? EMPTY_POSITIONS}
            hasSummary={hasSummaries}
            cross={crossPropsFor(summary.name, cross, crossableColumns)}
            isHidden={hiddenColumns.has(summary.name)}
            canHide={hiddenColumns.size < columnSummaries.length - 1}
            onToggleVisibility={() => onToggleColumnVisibility(summary.name)}
            rawNumbers={
              numberFormat === 'grouped' && isNumericType(summary.inferredType)
                ? { isRaw: rawNumberColumns.has(summary.name), onToggle: () => onToggleRawNumbers(summary.name) }
                : undefined
            }
            drag={canReorder ? {
              isDragged: dragged === summary.name,
              dropSide: dropTarget?.column === summary.name ? dropTarget.side : null,
              onStart: () => {
                draggedRef.current = summary.name;
                setDragged(summary.name);
              },
              onOver: (side) => {
                const from = draggedRef.current;
                if (!from) return false;
                if (dropTarget?.column !== summary.name || dropTarget.side !== side) {
                  setDropTarget(from === summary.name ? null : { column: summary.name, side });
                }
                return true;
              },
              onDrop: (side) => {
                const from = draggedRef.current;
                if (from) onMoveColumn(from, summary.name, side);
                endDrag();
              },
              onEnd: endDrag,
            } : undefined}
          />
        ))}
      </div>
    </div>
  );
}

interface ColumnRowProps {
  summary: ColumnSummary;
  isExpanded: boolean;
  onClick: () => void;
  stats: ColumnStats | null;
  isLoading: boolean;
  error: string | null;
  highlightPositions: Set<number>;
  hasSummary: boolean;
  /** "Cross with" of the top values (none for numeric columns by default). */
  cross: CrossProps | undefined;
  /** Hidden from the grid. */
  isHidden: boolean;
  /** False when this is the last column shown (it cannot be hidden). */
  canHide: boolean;
  onToggleVisibility: () => void;
  /** Set for numeric columns while the grid groups thousands. */
  rawNumbers?: { isRaw: boolean; onToggle: () => void };
  /** Set when the row can be dragged to move the grid column. */
  drag?: {
    isDragged: boolean;
    dropSide: DropSide | null;
    onStart: () => void;
    /** Returns false when no column of this list is being dragged. */
    onOver: (side: DropSide) => boolean;
    onDrop: (side: DropSide) => void;
    onEnd: () => void;
  };
}

/** Upper or lower half of the row under the cursor. */
function sideOf(e: React.DragEvent<HTMLElement>): DropSide {
  const rect = e.currentTarget.getBoundingClientRect();
  return e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
}

/** Summaries in the grid's column order (SUMMARIZE returns the source order). */
function orderSummaries(summaries: ColumnSummary[], columns: string[]): ColumnSummary[] {
  const byName = new Map(summaries.map((s) => [s.name, s]));
  const ordered = columns.flatMap((c) => byName.get(c) ?? []);
  const listed = new Set(columns);
  return [...ordered, ...summaries.filter((s) => !listed.has(s.name))];
}

function ColumnRow({ summary, isExpanded, onClick, stats, isLoading, error, highlightPositions, hasSummary, cross, isHidden, canHide, onToggleVisibility, rawNumbers, drag }: ColumnRowProps) {
  const TypeIcon = getTypeIcon(summary.inferredType);
  
  return (
    <div
      className={`column-row ${isExpanded ? 'expanded' : ''} ${isHidden ? 'hidden-in-grid' : ''} ${drag?.isDragged ? 'dragging' : ''} ${drag?.dropSide ? `drop-${drag.dropSide}` : ''}`}
      data-column-name={summary.name}
    >
      <div
        className={`column-row-header ${drag ? 'reorderable' : ''}`}
        onClick={onClick}
        draggable={!!drag}
        onDragStart={drag && ((e) => {
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData(COLUMN_DRAG_TYPE, summary.name);
          drag.onStart();
        })}
        onDragOver={drag && ((e) => {
          if (drag.onOver(sideOf(e))) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          }
        })}
        onDrop={drag && ((e) => {
          e.preventDefault();
          drag.onDrop(sideOf(e));
        })}
        onDragEnd={drag?.onEnd}
      >
        {drag && (
          <span className="column-row-grip" title={l10n.t("Drag to move the column")}>
            <GripVertical size={12} />
          </span>
        )}
        <CopyButton
          text={summary.name}
          title={l10n.t("Copy \"{0}\"", summary.name)}
          className="column-row-copy"
          size={12}
        />
        <Tooltip content={<span className="column-type-tooltip">{summary.inferredType}</span>} position="right">
          <span className="column-type-icon">
            <TypeIcon size={14} />
          </span>
        </Tooltip>
        <span className="column-name">
          <FuzzyHighlight text={summary.name} indices={highlightPositions} />
        </span>
        <span className="column-distinct" title={l10n.t("Distinct values (estimate)")}>
          {hasSummary ? `~${summary.distinctCount.toLocaleString(displayLang())}` : '—'}
        </span>
        <span className="column-null-pct" title={l10n.t("% null")}>
          {hasSummary && summary.nullPercent > 0 ? formatPercent(summary.nullPercent / 100, 1) : '—'}
        </span>
        <button
          className={`column-visibility-btn ${isHidden ? 'off' : ''}`}
          onClick={(e) => { e.stopPropagation(); onToggleVisibility(); }}
          disabled={!isHidden && !canHide}
          title={isHidden
            ? l10n.t("Show this column in the grid")
            : canHide ? l10n.t("Hide this column from the grid") : l10n.t("The last shown column cannot be hidden")}
        >
          {isHidden ? <EyeOff size={13} /> : <Eye size={13} />}
        </button>
        <span className="column-expand-icon">
          {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </span>
      </div>
      
      {isExpanded && (
        <div className="column-row-details">
          {rawNumbers && (
            <label
              className="column-raw-numbers"
              title={l10n.t("For codes and identifiers stored as numbers: 75001 instead of 75 001")}
            >
              <input type="checkbox" checked={!rawNumbers.isRaw} onChange={rawNumbers.onToggle} />
              {l10n.t("Thousands separators in the grid")}
            </label>
          )}
          {isLoading ? (
            <div className="column-details-loading">
              <div className="loading-spinner small" />
              <span>{l10n.t("Loading statistics...")}</span>
            </div>
          ) : error ? (
            <div className="column-details-error">
              <span className="error-icon">⚠</span>
              <span>{error}</span>
            </div>
          ) : stats ? (
            <ColumnDetails stats={stats} inferredType={summary.inferredType} cross={cross} />
          ) : (
            <div className="column-details-loading">
              <div className="loading-spinner small" />
              <span>{l10n.t("Loading statistics...")}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

