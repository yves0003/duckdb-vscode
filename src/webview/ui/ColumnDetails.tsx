import React, { useState } from 'react';
import type { ColumnStats } from '../types';
import { Histogram } from './Histogram';
import { TimeSeriesChart } from './TimeSeriesChart';
import { formatCount } from '../utils/format';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { l10n } from '../l10n';
import { useGridSettings } from '../gridSettings';

/**
 * Formats a stat value with at most `decimals` digits after the decimal
 * point (fileViewer.statsDecimals), using VS Code's display language.
 */
function formatStat(value: number, decimals: number): string {
  return value.toLocaleString(document.documentElement.lang || undefined, { maximumFractionDigits: decimals });
}

/**
 * Detailed column statistics view — shared between ColumnsPanel and FileOverview.
 * Shows stats grid, histograms, time series charts, and top values depending on type.
 */
export function ColumnDetails({ stats, inferredType }: { stats: ColumnStats; inferredType: string }) {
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
          <span className="column-stat-value">{stats.total.toLocaleString()}</span>
        </div>
        <div className="column-stat">
          <span className="column-stat-label">{l10n.t("Non-null")}</span>
          <span className="column-stat-value">{stats.nonNull.toLocaleString()}</span>
        </div>
        <div className="column-stat">
          <span className="column-stat-label">{l10n.t("Null")}</span>
          <span className="column-stat-value">{stats.nullCount.toLocaleString()}</span>
        </div>
        <div className="column-stat">
          <span className="column-stat-label">{l10n.t("Unique")}</span>
          <span className="column-stat-value">{stats.unique.toLocaleString()}</span>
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
      
      {/* Top values for string/boolean columns (not complex types) */}
      {stats.topValues && stats.topValues.length > 0 && !isComplexType && (
        <div className="column-top-values-section">
          <span className="column-section-title">{l10n.t("Top Values")}</span>
          <MiniTopValues data={stats.topValues} total={stats.nonNull} />
        </div>
      )}
    </div>
  );
}

interface NumericDistributionProps {
  stats: ColumnStats;
  histogram: { bucket: string; count: number }[];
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

type TopValue = { value: string; count: number; type: 'top_n' | 'other'; distinct?: number };

/** Values shown before the "Other" row. */
const VISIBLE_TOP_VALUES = 10;

export function MiniTopValues({ data, total }: { data: TopValue[]; total: number }) {
  const [showOthers, setShowOthers] = useState(false);
  const allTop = data.filter(d => d.type === 'top_n');
  const topItems = allTop.slice(0, VISIBLE_TOP_VALUES);
  const moreItems = allTop.slice(VISIBLE_TOP_VALUES);
  // Values the stats query did not return (beyond its limit).
  const remainder = data.find(d => d.type === 'other');

  // "Other" = everything after the first ten values.
  const otherCount = moreItems.reduce((sum, d) => sum + d.count, 0) + (remainder?.count ?? 0);
  const otherDistinct = moreItems.length + (remainder?.distinct ?? 0);
  const canExpand = moreItems.length > 0;
  const maxCount = Math.max(...topItems.map(d => d.count), otherCount);

  const renderRow = (item: TopValue, key: React.Key) => (
    <div key={key} className="mini-top-value">
      <div className="mini-top-value-bar-bg">
        <div
          className="mini-top-value-bar"
          style={{ width: `${(item.count / maxCount) * 100}%` }}
        />
      </div>
      <span className="mini-top-value-label" title={item.value}>
        {item.value}
      </span>
      <span className="mini-top-value-stats">
        <span className="mini-top-value-count">{formatCount(item.count)}</span>
        <span className="mini-top-value-pct">({((item.count / total) * 100).toFixed(0)}%)</span>
      </span>
    </div>
  );

  return (
    <div className="mini-top-values">
      {topItems.map((item, idx) => renderRow(item, idx))}
      {otherCount > 0 && (
        <div
          className={`mini-top-value other ${canExpand ? 'expandable' : ''}`}
          onClick={canExpand ? () => setShowOthers((v) => !v) : undefined}
          title={canExpand ? (showOthers ? l10n.t("Hide the other values") : l10n.t("Show the other values")) : undefined}
        >
          <div className="mini-top-value-bar-bg">
            <div
              className="mini-top-value-bar other"
              style={{ width: `${(otherCount / maxCount) * 100}%` }}
            />
          </div>
          <span className="mini-top-value-label other">
            {canExpand && (showOthers ? <ChevronDown size={10} /> : <ChevronRight size={10} />)}
            {l10n.t("Other ({0} values)", otherDistinct.toLocaleString())}
          </span>
          <span className="mini-top-value-stats">
            <span className="mini-top-value-count">{formatCount(otherCount)}</span>
            <span className="mini-top-value-pct">({((otherCount / total) * 100).toFixed(0)}%)</span>
          </span>
        </div>
      )}
      {showOthers && canExpand && (
        <div className="mini-top-values-more">
          {moreItems.map((item, idx) => renderRow(item, idx))}
          {remainder && remainder.count > 0 && (
            <div className="mini-top-values-remainder">
              {l10n.t("+ {0} more values ({1} rows) not listed", (remainder.distinct ?? 0).toLocaleString(), formatCount(remainder.count))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
