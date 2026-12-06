import React, { useState } from 'react';
import { formatCount, formatAxisNumber, formatDecimal, displayLang } from '../utils/format';

export interface HistogramBin {
  /** "start-end" as text (older stats). */
  bucket: string;
  count: number;
  /** Bounds of the bin, when the stats send them as numbers. */
  start?: number;
  end?: number;
}

interface HistogramProps {
  data: HistogramBin[];
  highlightValue?: number | null;
  highlightRange?: [number, number] | null;
  dataMin?: number;
  dataMax?: number;
  /** Decimals of the bounds in the tooltip (fileViewer.statsDecimals). */
  decimals?: number;
}

/** Bounds of a bin: the numbers sent with it, or parsed from "start-end". */
function binBounds(bin: HistogramBin): [number, number] | null {
  if (typeof bin.start === 'number' && typeof bin.end === 'number') {
    return [bin.start, bin.end];
  }
  // "a-b", where a and b may be negative ("-5--2").
  const match = /^(-?[\d.]+)-(-?[\d.]+)$/.exec(bin.bucket);
  return match ? [parseFloat(match[1]), parseFloat(match[2])] : null;
}

/** Label of a bin: "1 234,5 – 2 000" in the display language. */
export function histogramBinLabel(bin: HistogramBin, decimals = 2): string {
  const bounds = binBounds(bin);
  return bounds
    ? `${formatDecimal(bounds[0], decimals)} – ${formatDecimal(bounds[1], decimals)}`
    : bin.bucket;
}

export function Histogram({ data, highlightValue, highlightRange, dataMin, dataMax, decimals = 2 }: HistogramProps) {
  const [tooltip, setTooltip] = useState<{ bucket: string; count: number; x: number; y: number } | null>(null);
  // Filter and validate data
  const validData = data.filter(d => d.count != null && !isNaN(d.count));
  if (validData.length === 0) return null;
  
  const maxCount = Math.max(...validData.map(d => d.count));
  if (maxCount === 0) return null;
  
  // Limit to reasonable number of bars
  const displayData = validData.slice(0, 20);

  const binLabel = (bin: HistogramBin): string => histogramBinLabel(bin, decimals);

  const firstBounds = displayData.length > 0 ? binBounds(displayData[0]) : null;
  const lastBounds = displayData.length > 0 ? binBounds(displayData[displayData.length - 1]) : null;
  
  return (
    <div className="histogram-chart">
      {/* Y-axis labels */}
      <div className="histogram-y-labels">
        <span className="histogram-y-max">{formatCount(maxCount)}</span>
        <span className="histogram-y-mid">{formatCount(Math.round(maxCount / 2))}</span>
        <span className="histogram-y-zero">0</span>
      </div>
      
      {/* Chart area */}
      <div className="histogram-chart-area">
        {/* Bars */}
        <div className="histogram-bars">
          {displayData.map((item, idx) => (
            <div 
              key={idx} 
              className={`histogram-bar-wrapper ${tooltip?.bucket === item.bucket ? 'hovered' : ''}`}
              onMouseEnter={() => setTooltip({ bucket: item.bucket, count: item.count, x: 0, y: 0 })}
              onMouseLeave={() => setTooltip(null)}
            >
              <div 
                className="histogram-bar"
                style={{ height: `${(item.count / maxCount) * 100}%` }}
              />
              {/* Tooltip positioned relative to bar */}
              {tooltip?.bucket === item.bucket && (
                <div className="histogram-tooltip">
                  <div className="histogram-tooltip-value">{tooltip.count.toLocaleString(displayLang())}</div>
                  <div className="histogram-tooltip-label">{binLabel(item)}</div>
                </div>
              )}
            </div>
          ))}
          
          {/* Highlight line for stat hover */}
          {highlightValue !== null && highlightValue !== undefined && dataMin !== undefined && dataMax !== undefined && dataMax !== dataMin && (
            <div 
              className="histogram-stat-highlight"
              style={{ left: `${((highlightValue - dataMin) / (dataMax - dataMin)) * 100}%` }}
            />
          )}
          
          {/* Highlight range for IQR */}
          {highlightRange !== null && highlightRange !== undefined && dataMin !== undefined && dataMax !== undefined && dataMax !== dataMin && (
            <div 
              className="histogram-stat-range"
              style={{ 
                left: `${((highlightRange[0] - dataMin) / (dataMax - dataMin)) * 100}%`,
                width: `${((highlightRange[1] - highlightRange[0]) / (dataMax - dataMin)) * 100}%`
              }}
            />
          )}
        </div>
        
        {/* X-axis - show min, mid, max */}
        <div className="histogram-x-axis">
          <span className="histogram-x-label">
            {firstBounds ? formatAxisNumber(firstBounds[0]) : ''}
          </span>
          <span className="histogram-x-label">
            {firstBounds && lastBounds ? formatAxisNumber((firstBounds[0] + lastBounds[1]) / 2) : ''}
          </span>
          <span className="histogram-x-label">
            {lastBounds ? formatAxisNumber(lastBounds[1]) : ''}
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * Compact histogram for inline display (no axes)
 */
export function MiniHistogram({ data }: { data: HistogramBin[] }) {
  const validData = data.filter(d => d.count != null && !isNaN(d.count));
  if (validData.length === 0) return null;
  
  const maxCount = Math.max(...validData.map(d => d.count));
  if (maxCount === 0) return null;
  
  return (
    <div className="mini-histogram">
      {validData.slice(0, 15).map((item, idx) => (
        <div 
          key={idx} 
          className="mini-histogram-bar" 
          style={{ height: `${(item.count / maxCount) * 100}%` }}
          title={`${histogramBinLabel(item)}: ${item.count.toLocaleString(displayLang())}`}
        />
      ))}
    </div>
  );
}
