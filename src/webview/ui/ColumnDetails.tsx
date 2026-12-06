import React, { useEffect, useRef, useState } from 'react';
import type { ColumnStats } from '../types';
import { Histogram } from './Histogram';
import { TimeSeriesChart } from './TimeSeriesChart';
import { formatCount, formatDecimal, formatPercent, displayLang } from '../utils/format';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { l10n } from '../l10n';
import { useGridSettings } from '../gridSettings';
import { CrossSelect, type CrossProps } from './CrossCounts';

/**
 * Formats a stat value with at most `decimals` digits after the decimal
 * point (fileViewer.statsDecimals), using VS Code's display language.
 */
function formatStat(value: number, decimals: number): string {
  return formatDecimal(value, decimals);
}

/**
 * Detailed column statistics view — shared between ColumnsPanel and FileOverview.
 * Shows stats grid, histograms, time series charts, and top values depending on type.
 */
export function ColumnDetails({ stats, inferredType, cross }: {
  stats: ColumnStats;
  inferredType: string;
  /** "Cross with" (Columns panel and schema overview). */
  cross?: CrossProps;
}) {
  const { statsDecimals } = useGridSettings();
  const isNumeric = stats.type === 'numeric' && (stats.mean !== undefined || stats.quantiles !== undefined);
  const isDate = stats.type === 'date' && stats.timeseries;
  
  // Complex types: UUID, JSON, STRUCT, LIST, MAP, arrays (e.g., BIGINT[])
  const isComplexType = /^(UUID|JSON|STRUCT|LIST|MAP|ARRAY)/i.test(inferredType) || /\[\]$/.test(inferredType);
  
  return (
    <div className="column-details">
      <div className="column-stats-grid">
        <div className="column-stat">
          <span className="column-stat-label">{l10n.t("Total")}</span>
          <span className="column-stat-value">{stats.total.toLocaleString(displayLang())}</span>
        </div>
        <div className="column-stat">
          <span className="column-stat-label">{l10n.t("Non-null")}</span>
          <span className="column-stat-value">{stats.nonNull.toLocaleString(displayLang())}</span>
        </div>
        <div className="column-stat">
          <span className="column-stat-label">{l10n.t("Null")}</span>
          <span className="column-stat-value">{stats.nullCount.toLocaleString(displayLang())}</span>
        </div>
        <div className="column-stat">
          <span className="column-stat-label">{l10n.t("Unique")}</span>
          <span className="column-stat-value">{stats.unique.toLocaleString(displayLang())}</span>
        </div>
      </div>
      
      {/* Time series chart for date/timestamp columns */}
      {isDate && stats.timeseries && (
        <TimeSeriesChart data={stats.timeseries} />
      )}
      
      {/* Histogram with stats table for numeric columns */}
      {isNumeric && stats.histogram && stats.histogram.length > 0 ? (
        <NumericDistribution 
          stats={stats}
          histogram={stats.histogram}
          statsDecimals={statsDecimals}
        />
      ) : (!isDate && !isComplexType && (stats.min !== null || stats.max !== null)) ? (
        <div className="column-stats-grid">
          <div className="column-stat">
            <span className="column-stat-label">{l10n.t("Min")}</span>
            <span className="column-stat-value">{stats.min ?? 'NULL'}</span>
          </div>
          <div className="column-stat">
            <span className="column-stat-label">{l10n.t("Max")}</span>
            <span className="column-stat-value">{stats.max ?? 'NULL'}</span>
          </div>
          {stats.mean !== undefined && (
            <div className="column-stat">
              <span className="column-stat-label">{l10n.t("Mean")}</span>
              <span className="column-stat-value">
                {formatStat(stats.mean, statsDecimals)}
              </span>
            </div>
          )}
          {stats.stddev !== undefined && (
            <div className="column-stat">
              <span className="column-stat-label">{l10n.t("Std Dev")}</span>
              <span className="column-stat-value">
                {formatStat(stats.stddev, statsDecimals)}
              </span>
            </div>
          )}
          {stats.sum !== undefined && (
            <div className="column-stat">
              <span className="column-stat-label">{l10n.t("Sum")}</span>
              <span className="column-stat-value">
                {formatStat(stats.sum, statsDecimals)}
              </span>
            </div>
          )}
        </div>
      ) : null}
      
      {/* "Cross with", then the top values: crossed, each value expands to
          the values of the other column. Numeric columns have no top values
          until a column is crossed. */}
      {cross && !isComplexType && (
        <CrossSelect column={stats.column} columns={cross.columns} choice={cross.choice} onChoose={cross.onChoose} />
      )}
      {!isComplexType && <TopValuesSection stats={stats} cross={cross} />}
    </div>
  );
}

interface NumericDistributionProps {
  stats: ColumnStats;
  histogram: { bucket: string; count: number; start?: number; end?: number }[];
  statsDecimals: number;
}

function NumericDistribution({ stats, histogram, statsDecimals }: NumericDistributionProps) {
  const [highlightValue, setHighlightValue] = useState<number | null>(null);
  const [highlightRange, setHighlightRange] = useState<[number, number] | null>(null);
  
  const min = stats.min !== null ? Number(stats.min) : null;
  const max = stats.max !== null ? Number(stats.max) : null;
  
  const formatVal = (v: number | undefined) => 
    v !== undefined ? formatStat(v, statsDecimals) : '—';
  
  // Only the percentiles are estimates (approx_quantile); the rest is exact.
  const statRows: { key: string; label: string; value: number | undefined; approx?: boolean; isRange?: [number, number] }[] = [
    { key: 'min', label: l10n.t('Min'), value: min ?? undefined },
    { key: 'max', label: l10n.t('Max'), value: max ?? undefined },
    { key: 'q05', label: l10n.t('5th %'), value: stats.quantiles?.q05, approx: true },
    { key: 'q25', label: l10n.t('25th %'), value: stats.quantiles?.q25, approx: true },
    { key: 'q50', label: l10n.t('50th % (median)'), value: stats.quantiles?.q50, approx: true },
    { key: 'q75', label: l10n.t('75th %'), value: stats.quantiles?.q75, approx: true },
    { key: 'q95', label: l10n.t('95th %'), value: stats.quantiles?.q95, approx: true },
    { key: 'mean', label: l10n.t('Mean'), value: stats.mean },
    { key: 'stddev', label: l10n.t('Std Dev'), value: stats.stddev },
    { key: 'sum', label: l10n.t('Sum'), value: stats.sum },
  ];
  
  const iqrRange: [number, number] | undefined = 
    stats.quantiles?.q25 !== undefined && stats.quantiles?.q75 !== undefined
      ? [stats.quantiles.q25, stats.quantiles.q75]
      : undefined;
  
  return (
    <div className="numeric-distribution">
      <span className="column-section-title">{l10n.t("Distribution")}</span>
      
        <Histogram
        data={histogram} 
        highlightValue={highlightValue}
        highlightRange={highlightRange}
        dataMin={min ?? undefined}
        dataMax={max ?? undefined}
        decimals={statsDecimals}
      />
      
      <div className="stats-table">
        <div className="stats-table-header">{l10n.t("Statistics")}</div>
        {statRows.map((row, idx) => (
          <div 
            key={idx}
            className={`stats-table-row ${highlightValue === row.value ? 'highlighted' : ''}`}
            onMouseEnter={() => {
              if (row.value !== undefined) {
                if ((row.key === 'q25' || row.key === 'q75') && iqrRange) {
                  setHighlightValue(row.value);
                  setHighlightRange(iqrRange);
                } 
                else if (row.key === 'sum') {
                  // The sum is not a point of the distribution: nothing to highlight.
                  setHighlightValue(null);
                  setHighlightRange(null);
                }
                else if (row.key === 'stddev' && stats.mean !== undefined && stats.stddev !== undefined) {
                  setHighlightValue(null);
                  setHighlightRange([stats.mean - stats.stddev, stats.mean]);
                }
                else {
                  setHighlightValue(row.value);
                  setHighlightRange(null);
                }
              }
            }}
            onMouseLeave={() => {
              setHighlightValue(null);
              setHighlightRange(null);
            }}
          >
            <span
              className="stats-table-label"
              title={row.approx ? l10n.t("Estimate: percentiles are approximated without sorting every value") : undefined}
            >
              {row.approx ? `${row.label} ≈` : row.label}
            </span>
            <span className="stats-table-value">{formatVal(row.value)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** A top value; with "Cross with", the values of the other column in it. */
interface TopValueRow {
  value: string | null;
  count: number;
  /** Most frequent values of the crossed column for this value. */
  items?: { value: string | null; count: number }[];
  /** Distinct values of the crossed column for this value. */
  distinctItems?: number;
}

type BoxContent = Pick<React.ComponentProps<typeof TopValuesBox>, 'rows' | 'total' | 'remainder'>;

/** The top values of the stats query (no crossing). */
function plainTopValues(stats: ColumnStats): BoxContent | null {
  if (!stats.topValues || stats.topValues.length === 0) return null;
  return {
    rows: stats.topValues.filter((v) => v.type === 'top_n'),
    total: stats.nonNull,
    remainder: stats.topValues.find((v) => v.type === 'other') ?? null,
  };
}

/** Top values crossed with another column. */
function crossedTopValues(data: NonNullable<CrossProps['data']>): BoxContent {
  const listed = data.groups.reduce((sum, g) => sum + g.count, 0);
  return {
    rows: data.groups,
    total: data.rows,
    remainder: data.groupCount > data.groups.length
      ? { distinct: data.groupCount - data.groups.length, count: data.rows - listed }
      : null,
  };
}

/**
 * Top values, crossed with another column when one is chosen. While the
 * counts of a new choice load, the list shown so far stays in place (dimmed)
 * instead of giving way to a loading message, so the box does not jump.
 */
function TopValuesSection({ stats, cross }: { stats: ColumnStats; cross?: CrossProps }) {
  const choice = cross?.choice;
  const data = choice ? cross?.data : undefined;
  const loading = !!choice && !data && !cross?.error;

  // Counts are dropped when filters change: ask again.
  useEffect(() => {
    if (cross && choice && !cross.data && !cross.loading && !cross.error) {
      cross.onRequest(stats.column, choice);
    }
  }, [stats.column, choice, cross?.data, cross?.loading, cross?.error]);

  const fresh = data ? crossedTopValues(data) : choice ? null : plainTopValues(stats);
  const shownRef = useRef<BoxContent | null>(null);
  if (fresh) shownRef.current = fresh;
  // Loading: keep what was shown (previous crossing or plain top values).
  const content = fresh ?? (loading ? shownRef.current ?? plainTopValues(stats) : null);

  if (!content && !loading && !(choice && cross?.error)) return null;

  return (
    <div className="column-top-values-section">
      <div className="top-values-title">
        <span className="column-section-title">
          {l10n.t("Distinct Values")}
          {loading && <span className="loading-spinner small top-values-spinner" />}
        </span>
        {choice && cross && (
          <button
            className="top-values-cancel"
            onClick={() => cross.onChoose(null)}
            title={l10n.t("Stop crossing with {0}", choice)}
          >
            <X size={11} />
          </button>
        )}
      </div>
      {choice && cross?.error ? (
        <div className="column-details-error">
          <span className="error-icon">⚠</span>
          <span>{cross.error}</span>
        </div>
      ) : content ? (
        <div className={loading ? 'top-values-loading' : undefined}>
          <TopValuesBox {...content} />
        </div>
      ) : (
        <div className="column-details-loading">
          <div className="loading-spinner small" />
          <span>{l10n.t("Counting combinations...")}</span>
        </div>
      )}
    </div>
  );
}

const pctOf = (count: number, total: number) => formatPercent(total > 0 ? count / total : 0);

const keyOf = (value: string | null) => (value === null ? '\u0000null' : value);

const valueText = (value: string | null) =>
  value === null ? <span className="top-value-null">NULL</span> : value;

/**
 * Top values in a box of five rows that scrolls for the others; the values
 * the query did not return are summed up below it. A value crossed with
 * several values of another column expands to them ("(3)"); with a single
 * one, it is shown next to the value.
 */
export function TopValuesBox({ rows, total, remainder }: {
  rows: TopValueRow[];
  total: number;
  remainder: { distinct?: number; count: number } | null;
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const maxCount = Math.max(1, ...rows.map((r) => r.count));
  const toggle = (value: string | null) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(keyOf(value))) next.add(keyOf(value));
      return next;
    });

  return (
    <>
      <div className="top-values-box">
        {rows.map((row) => {
          const several = (row.distinctItems ?? 0) > 1;
          const isOpen = several && open.has(keyOf(row.value));
          const single = row.items && row.distinctItems === 1 ? row.items[0] : null;
          const unlisted = several && row.items
            ? { values: row.distinctItems! - row.items.length, rows: row.count - row.items.reduce((sum, it) => sum + it.count, 0) }
            : null;
          return (
            // One block per value with its values: an open value sticks to
            // the top of the box only while its own values scroll past.
            <div key={keyOf(row.value)} className="top-value-group">
              <div
                className={`mini-top-value ${several ? 'expandable' : ''} ${isOpen ? 'open' : ''}`}
                onClick={several ? () => toggle(row.value) : undefined}
                title={several ? (isOpen ? l10n.t("Hide the values of the other column") : l10n.t("Show the values of the other column")) : undefined}
              >
                <div className="mini-top-value-bar-bg">
                  <div className="mini-top-value-bar" style={{ width: `${(row.count / maxCount) * 100}%` }} />
                </div>
                <span className="mini-top-value-label" title={row.value ?? 'NULL'}>
                  {several && (isOpen ? <ChevronDown size={10} /> : <ChevronRight size={10} />)}
                  {valueText(row.value)}
                  {several && <span className="top-value-modalities"> ({row.distinctItems!.toLocaleString(displayLang())})</span>}
                  {single && <span className="top-value-partner"> — {valueText(single.value)}</span>}
                </span>
                <span className="mini-top-value-stats">
                  <span className="mini-top-value-count">{formatCount(row.count)}</span>
                  <span className="mini-top-value-pct">({pctOf(row.count, total)})</span>
                </span>
              </div>
              {isOpen && row.items!.map((item) => (
                <div key={keyOf(row.value) + '\u0001' + keyOf(item.value)} className="mini-top-value sub">
                  <div className="mini-top-value-bar-bg">
                    <div className="mini-top-value-bar" style={{ width: `${(item.count / row.count) * 100}%` }} />
                  </div>
                  <span className="mini-top-value-label" title={item.value ?? 'NULL'}>{valueText(item.value)}</span>
                  <span className="mini-top-value-stats">
                    <span className="mini-top-value-count">{formatCount(item.count)}</span>
                    <span className="mini-top-value-pct">({pctOf(item.count, row.count)})</span>
                  </span>
                </div>
              ))}
              {isOpen && unlisted && unlisted.values > 0 && (
                <div className="mini-top-values-remainder sub">
                  {l10n.t("+ {0} more values ({1} rows) not listed", unlisted.values.toLocaleString(displayLang()), formatCount(unlisted.rows))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {remainder && remainder.count > 0 && (
        <div className="mini-top-values-remainder">
          {l10n.t("+ {0} more values ({1} rows) not listed", (remainder.distinct ?? 0).toLocaleString(displayLang()), formatCount(remainder.count))}
        </div>
      )}
    </>
  );
}
