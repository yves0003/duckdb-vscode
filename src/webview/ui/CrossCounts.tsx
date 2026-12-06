import React, { useMemo } from 'react';
import type { CrossCounts } from '../types';
import { l10n } from '../l10n';
import { suggestCrossColumns } from '../utils/crossColumns';

/** Key of a cross count: the column of the top values, then the crossed one. */
export function crossKey(column: string, crossColumn: string): string {
  return `${column}\u0000${crossColumn}`;
}

/**
 * "Cross with" of a column's top values (Columns panel and schema
 * overview): the column chosen and the counts computed for it, held by
 * useCrossCounts.
 */
export interface CrossProps {
  /** Every column of the result, in display order. */
  columns: string[];
  /** The crossed column, if one is chosen. */
  choice: string | undefined;
  onChoose: (crossColumn: string | null) => void;
  data: CrossCounts | undefined;
  loading: boolean;
  error: string | null;
  /** Asks for the counts (on choice, and again after filters changed). */
  onRequest: (column: string, crossColumn: string) => void;
}

/** List of the columns to cross with; likely partners come first. */
export function CrossSelect({ column, columns, choice, onChoose }: Pick<CrossProps, 'columns' | 'choice' | 'onChoose'> & { column: string }) {
  const suggested = useMemo(() => suggestCrossColumns(column, columns), [column, columns]);
  const others = useMemo(
    () => columns.filter((c) => c !== column && !suggested.includes(c)),
    [column, columns, suggested]
  );
  return (
    <label className="cross-select-label">
      <span className="column-section-title">{l10n.t("Cross with")}</span>
      <select
        className="cross-select"
        value={choice ?? ''}
        onChange={(e) => onChoose(e.target.value || null)}
      >
        <option value="">{l10n.t("— none —")}</option>
        {suggested.length > 0 && (
          <optgroup label={l10n.t("Suggested")}>
            {suggested.map((c) => <option key={c} value={c}>{c}</option>)}
          </optgroup>
        )}
        <optgroup label={l10n.t("All columns")}>
          {others.map((c) => <option key={c} value={c}>{c}</option>)}
        </optgroup>
      </select>
    </label>
  );
}
