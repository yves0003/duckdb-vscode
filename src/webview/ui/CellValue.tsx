import React from 'react';

/** DATE, TIME and TIMESTAMP columns, with or without time zone (not lists of them). */
const TEMPORAL_TYPE = /^(DATE|TIME|TIMESTAMP)(_(S|MS|NS))?\b[^[]*$/i;

/**
 * Renders a cell value with type-appropriate styling
 * Handles: null, boolean, number, date, object/JSON, and strings.
 * Dates arrive as text formatted by DuckDB; `type` (the column's DuckDB
 * type) tells them apart from ordinary strings.
 */
export function CellValue({ value, type }: { value: unknown; type?: string }) {
  if (value === null || value === undefined) {
    return <span className="null-value">NULL</span>;
  }
  
  if (typeof value === 'boolean') {
    return <span className="bool-value">{value ? 'true' : 'false'}</span>;
  }
  
  if (typeof value === 'number') {
    return <span className="num-value">{formatNumber(value)}</span>;
  }
  
  if (type && TEMPORAL_TYPE.test(type.trim())) {
    return <span className="date-value">{String(value)}</span>;
  }
  
  if (typeof value === 'object') {
    return <span className="json-value">{JSON.stringify(value)}</span>;
  }
  
  const strValue = String(value);
  const isTruncated = strValue.length > 100;
  
  return (
    <span className="str-value" title={isTruncated ? strValue : undefined}>
      {isTruncated ? strValue.slice(0, 100) + '…' : strValue}
    </span>
  );
}

/** Format number for display - integers as-is, floats to 6 decimal places */
function formatNumber(num: number): string {
  if (Number.isInteger(num)) return String(num);
  return String(Math.round(num * 1e6) / 1e6);
}
