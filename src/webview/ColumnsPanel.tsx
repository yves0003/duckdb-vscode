import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import type { ColumnStats, ColumnSummary } from './types';
import { Fzf, FzfResultItem } from 'fzf';
import { Tooltip } from './ui/Tooltip';
import { ColumnDetails } from './ui/ColumnDetails';
import { Toggle } from './ui/Toggle';
import { IconButton } from './ui/IconButton';
import { FuzzyHighlight, EMPTY_POSITIONS } from './ui/FuzzyHighlight';
import { CopyButton } from './ui/CopyButton';
import { formatCount } from './utils/format';
import { 
  X, ChevronRight, ChevronDown, Search, BarChart2, GripVertical,
} from 'lucide-react';
import { getTypeIcon } from './utils/typeIcons';
import './styles.css';
import { l10n } from './l10n';
import { COLUMN_DRAG_TYPE, type DropSide } from './utils/columnOrder';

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
  const getSortIndicator = (column: 'name' | 'unique' | 'null') => {
    if (sortOption === `${column}-desc`) return ' ↓';
    if (sortOption === `${column}-asc`) return ' ↑';
    return '';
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
          <IconButton icon={<X size={16} />} tooltip={l10n.t("Close")} onClick={onClose} />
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
          <button className="btn" onClick={onGenerateSummaries}>
            <BarChart2 size={12} />
            {l10n.t("Generate stats for all columns")}
          </button>
        </div>
      )}

      {/* Column list header */}
      <div className="columns-list-header">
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
          {l10n.t("Unique")}{getSortIndicator('unique')}
        </span>
        <span 
          className={`columns-list-header-null sortable ${sortOption.startsWith('null') ? 'sorted' : ''}`}
          onClick={() => handleHeaderSort('null')}
          title={l10n.t("Sort by null percentage")}
        >
          {l10n.t("Null %")}{getSortIndicator('null')}
        </span>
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

function ColumnRow({ summary, isExpanded, onClick, stats, isLoading, error, highlightPositions, hasSummary, drag }: ColumnRowProps) {
  const TypeIcon = getTypeIcon(summary.inferredType);
  
  return (
    <div
      className={`column-row ${isExpanded ? 'expanded' : ''} ${drag?.isDragged ? 'dragging' : ''} ${drag?.dropSide ? `drop-${drag.dropSide}` : ''}`}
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
          {hasSummary ? `~${summary.distinctCount.toLocaleString()}` : '—'}
        </span>
        <span className="column-null-pct" title={l10n.t("% null")}>
          {hasSummary && summary.nullPercent > 0 ? `${summary.nullPercent.toFixed(1)}%` : '—'}
        </span>
        <span className="column-expand-icon">
          {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </span>
      </div>
      
      {isExpanded && (
        <div className="column-row-details">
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
            <ColumnDetails stats={stats} inferredType={summary.inferredType} />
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

