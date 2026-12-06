import React from 'react';
import type { NumberFormat } from '../gridSettings';
import { formatGridNumber, formatGridBigInt, isBigIntText } from '../utils/numberFormat';

/** DATE, TIME and TIMESTAMP columns, with or without time zone (not lists of them). */
const TEMPORAL_TYPE = /^(DATE|TIME|TIMESTAMP)(_(S|MS|NS))?\b[^[]*$/i;

/** VS Code's display language, for thousands and decimal separators. */
const displayLang = () => document.documentElement.lang || undefined;

/**
 * Renders a cell value with type-appropriate styling
 * Handles: null, boolean, number, date, object/JSON, and strings.
 * Dates arrive as text formatted by DuckDB; `type` (the column's DuckDB
 * type) tells them apart from ordinary strings.
 */
export function CellValue({ value, type, numberFormat = 'grouped' }: { value: unknown; type?: string; numberFormat?: NumberFormat }) {
  if (value === null || value === undefined) {
    return <span className="null-value">NULL</span>;
  }
  
  if (typeof value === 'boolean') {
    return <span className="bool-value">{value ? 'true' : 'false'}</span>;
  }
  
  if (typeof value === 'number') {
    return <span className="num-value">{formatGridNumber(value, numberFormat, displayLang())}</span>;
  }

  // Integers too large for a JS number keep all their digits as text.
  if (typeof value === 'string' && isBigIntText(value, type)) {
    return <span className="num-value">{formatGridBigInt(value, numberFormat, displayLang())}</span>;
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
