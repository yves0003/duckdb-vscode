/**
 * Shared formatting utilities for the webview.
 * Consolidates duplicated formatCount/formatNumber across components.
 */

/**
 * VS Code's display language (set on the page by the extension), for
 * thousands and decimal separators; undefined outside a webview (tests).
 */
export function displayLang(): string | undefined {
  return typeof document !== "undefined" ? document.documentElement.lang || undefined : undefined;
}

const formats = new Map<string, Intl.NumberFormat>();

/** Cached number formats, per language and options. */
function numberFormat(lang: string | undefined, options: Intl.NumberFormatOptions): Intl.NumberFormat {
  const key = `${lang ?? ""}|${JSON.stringify(options)}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(lang, options);
    formats.set(key, format);
  }
  return format;
}

/**
 * Format a count for compact display, in the display language:
 * 950 → "950", 1500 → "1.5K" ("1,5 k" in French), 2000000 → "2M".
 */
export function formatCount(count: number, lang: string | undefined = displayLang()): string {
  if (Math.abs(count) < 1000) {
    return String(count);
  }
  return numberFormat(lang, { notation: "compact", maximumFractionDigits: 1 }).format(count);
}

/**
 * Format a number for chart axes, compact, in the display language:
 * 0.25 → "0.25", 1234.5 → "1.2K" ("1,2 k" in French).
 */
export function formatAxisNumber(num: number, lang: string | undefined = displayLang()): string {
  return Math.abs(num) >= 1000
    ? numberFormat(lang, { notation: "compact", maximumFractionDigits: 1 }).format(num)
    : numberFormat(lang, { maximumFractionDigits: 2 }).format(num);
}

/**
 * A share (0–1) as a percentage in the display language ("57 %" in French,
 * "57%" in English). A share above 0 that would round to 0 shows as "<1%"
 * (or "<0.1%" with one decimal), so small values do not read as none.
 */
export function formatPercent(share: number, decimals = 0, lang: string | undefined = displayLang()): string {
  const format = numberFormat(lang, {
    style: "percent",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  const smallest = 10 ** -(decimals + 2);
  if (share > 0 && share < smallest) {
    return `<${format.format(smallest)}`;
  }
  return format.format(Number.isFinite(share) ? share : 0);
}

/** A stat value with at most `decimals` decimals, in the display language. */
export function formatDecimal(value: number, decimals: number, lang: string | undefined = displayLang()): string {
  return numberFormat(lang, { maximumFractionDigits: decimals }).format(value);
}

/**
 * Convert any value to a string representation for clipboard/text export.
 */
export function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/**
 * Format a table (columns + rows) as tab-separated text for clipboard.
 */
export function formatTableAsText(
  columns: string[],
  rows: Record<string, unknown>[]
): string {
  const header = columns.join("\t");
  const body = rows
    .map((row) => columns.map((col) => formatValue(row[col])).join("\t"))
    .join("\n");
  return `${header}\n${body}`;
}
