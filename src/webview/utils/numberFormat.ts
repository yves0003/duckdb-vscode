/**
 * Numbers in grid cells (fileViewer.numberFormat). Plain functions, so they
 * can be unit-tested without a browser; CellValue passes VS Code's display
 * language. Copies use the raw value (utils/format), never this text.
 */
import type { NumberFormat } from '../gridSettings';

/** Numeric column types (DECIMAL(10,2), DOUBLE, BIGINT…). */
const NUMERIC_TYPE = /^(U?(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)|INT\d*|FLOAT\d*|DOUBLE|REAL|DECIMAL|NUMERIC|BIGNUM|VARINT)\b/i;

/** True for a numeric column type, such as `DECIMAL(10,2)` or `BIGINT`. */
export function isNumericType(type: string | undefined): boolean {
  return NUMERIC_TYPE.test((type ?? '').trim());
}

/** Integer columns, whose values beyond ±2^53 arrive as digit strings. */
const INTEGER_TYPE = /^(U?(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)|INT\d*|BIGNUM|VARINT)$/i;

/** A big integer sent as text (see serializeValue in services/duckdb.ts). */
export function isBigIntText(value: string, type: string | undefined): boolean {
  return !!type && INTEGER_TYPE.test(type.trim()) && /^-?\d+$/.test(value);
}

const formats = new Map<string, Intl.NumberFormat>();

/**
 * One formatter per language, shared by every cell: thousands separators
 * from 10,000 on ("min2": 2024 stays 2024), at most 6 decimals.
 */
function groupedFormat(lang: string | undefined): Intl.NumberFormat {
  const key = lang ?? '';
  let format = formats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(lang, {
      maximumFractionDigits: 6,
      // Not yet in TypeScript's ES2022 Intl types.
      useGrouping: 'min2' as unknown as boolean,
    });
    formats.set(key, format);
  }
  return format;
}

/** A number for display, with at most 6 decimals. */
export function formatGridNumber(num: number, numberFormat: NumberFormat, lang?: string): string {
  if (numberFormat === 'grouped' && Number.isFinite(num)) {
    return groupedFormat(lang).format(num);
  }
  if (Number.isInteger(num)) {
    return String(num);
  }
  return String(Math.round(num * 1e6) / 1e6);
}

/** A big integer (digit string) for display, keeping every digit. */
export function formatGridBigInt(digits: string, numberFormat: NumberFormat, lang?: string): string {
  return numberFormat === 'grouped' ? groupedFormat(lang).format(BigInt(digits)) : digits;
}
