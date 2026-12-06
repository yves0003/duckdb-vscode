/**
 * State of "Cross with" (a column's distinct values crossed with another
 * column), shared by the Columns panel of the results grid and the schema
 * overview: the column chosen per column, and the counts asked for.
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import type { CrossCounts } from './types';
import { crossKey, type CrossProps } from './ui/CrossCounts';
import { useGridSettings } from './gridSettings';

export interface CrossCountsState {
  /** Crossed column, per column. */
  choices: Record<string, string>;
  /** Counts received, by crossKey(column, crossed column). */
  data: Record<string, CrossCounts>;
  loading: ReadonlySet<string>;
  errors: Record<string, string>;
  choose: (column: string, crossColumn: string | null) => void;
  /** Asks the extension for the counts of a pair. */
  request: (groupColumn: string, itemColumn: string) => void;
  /** Counts (or an error) sent back by the extension. */
  receive: (groupColumn: string, itemColumn: string, data: CrossCounts | null, error: string | undefined) => void;
  /** Drops the counts received (filters changed); choices are kept. */
  clearCounts: () => void;
}

/**
 * `send` posts the request to the extension; it returns false when it
 * cannot (no result yet), so the pair is not shown as loading.
 */
export function useCrossCounts(
  send: (groupColumn: string, itemColumn: string) => boolean,
  failedMessage: string
): CrossCountsState {
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [data, setData] = useState<Record<string, CrossCounts>>({});
  const [loading, setLoading] = useState<ReadonlySet<string>>(() => new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  // Latest `send` (it changes with filters), without changing `request`.
  const sendRef = useRef(send);
  sendRef.current = send;

  const choose = useCallback((column: string, crossColumn: string | null) => {
    setChoices((prev) => {
      const next = { ...prev };
      if (crossColumn) {next[column] = crossColumn;}
      else {delete next[column];}
      return next;
    });
  }, []);

  const request = useCallback((groupColumn: string, itemColumn: string) => {
    if (!sendRef.current(groupColumn, itemColumn)) {return;}
    const key = crossKey(groupColumn, itemColumn);
    setLoading((prev) => new Set(prev).add(key));
    setErrors((prev) => {
      if (!(key in prev)) {return prev;}
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const receive = useCallback(
    (groupColumn: string, itemColumn: string, counts: CrossCounts | null, error: string | undefined) => {
      const key = crossKey(groupColumn, itemColumn);
      setLoading((prev) => {
        if (!prev.has(key)) {return prev;}
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
      if (counts) {
        setData((prev) => ({ ...prev, [key]: counts }));
      } else {
        setErrors((prev) => ({ ...prev, [key]: error || failedMessage }));
      }
    },
    [failedMessage]
  );

  const clearCounts = useCallback(() => {
    setData({});
    setErrors({});
  }, []);

  return useMemo(
    () => ({ choices, data, loading, errors, choose, request, receive, clearCounts }),
    [choices, data, loading, errors, choose, request, receive, clearCounts]
  );
}

/**
 * Columns that can be crossed: all of them, or only the non-numeric ones
 * unless the fileViewer.crossNumericColumns setting is on.
 */
export function useCrossableColumns(columns: string[], isNumeric: (column: string) => boolean): string[] {
  const { crossNumericColumns } = useGridSettings();
  return useMemo(
    () => (crossNumericColumns ? columns : columns.filter((c) => !isNumeric(c))),
    [columns, crossNumericColumns, isNumeric]
  );
}

/** "Cross with" of a column, or undefined when it cannot be crossed. */
export function crossPropsFor(
  column: string,
  cross: CrossCountsState,
  crossableColumns: string[]
): CrossProps | undefined {
  if (!crossableColumns.includes(column)) {return undefined;}
  const chosen = cross.choices[column];
  const choice = chosen && crossableColumns.includes(chosen) ? chosen : undefined;
  const key = choice ? crossKey(column, choice) : '';
  return {
    columns: crossableColumns,
    choice,
    onChoose: (c) => cross.choose(column, c),
    data: choice ? cross.data[key] : undefined,
    loading: choice ? cross.loading.has(key) : false,
    error: choice ? cross.errors[key] ?? null : null,
    onRequest: cross.request,
  };
}
