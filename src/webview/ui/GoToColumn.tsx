import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Fzf } from 'fzf';
import { EyeOff } from 'lucide-react';
import { l10n } from '../l10n';
import { getTypeIcon } from '../utils/typeIcons';
import { FuzzyHighlight, EMPTY_POSITIONS } from './FuzzyHighlight';

interface GoToColumnProps {
  /** Every column, in display order (hidden ones included). */
  columns: string[];
  typeOf: (column: string) => string;
  hiddenColumns: ReadonlySet<string>;
  onChoose: (column: string) => void;
  onClose: () => void;
}

/**
 * "Go to column": a quick-open list of the grid's columns with fuzzy
 * search. Arrows move, Enter goes to the column, Escape closes.
 */
export function GoToColumn({ columns, typeOf, hiddenColumns, onChoose, onClose }: GoToColumnProps) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const boxRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const fzf = useMemo(() => new Fzf(columns), [columns]);
  const matches = useMemo(() => {
    if (!query.trim()) return columns.map((c) => ({ column: c, positions: EMPTY_POSITIONS }));
    return fzf.find(query).map((e) => ({ column: e.item, positions: e.positions }));
  }, [columns, fzf, query]);

  useEffect(() => setActive(0), [query]);

  // Keep the active item in view while moving with the arrows.
  useEffect(() => {
    const item = listRef.current?.children[active] as HTMLElement | undefined;
    item?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  // Close on a click outside.
  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [onClose]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(i + 1, matches.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const match = matches[active];
      if (match) {
        onChoose(match.column);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  };

  return (
    <div className="goto-column" ref={boxRef} role="dialog" aria-label={l10n.t("Go to column")}>
      <input
        className="goto-column-input"
        autoFocus
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={l10n.t("Go to column...")}
        spellCheck={false}
      />
      {matches.length === 0 ? (
        <div className="goto-column-empty">{l10n.t("No matching column")}</div>
      ) : (
        <ul className="goto-column-list" ref={listRef} role="listbox">
          {matches.map(({ column, positions }, i) => {
            const TypeIcon = getTypeIcon(typeOf(column));
            const hidden = hiddenColumns.has(column);
            return (
              <li
                key={column}
                role="option"
                aria-selected={i === active}
                className={`goto-column-item ${i === active ? 'active' : ''} ${hidden ? 'hidden-in-grid' : ''}`}
                onMouseMove={() => setActive(i)}
                onClick={() => onChoose(column)}
                title={hidden ? l10n.t("Hidden: choosing it shows it again") : typeOf(column)}
              >
                <span className="column-type-icon"><TypeIcon size={12} /></span>
                <span className="goto-column-name">
                  <FuzzyHighlight text={column} indices={positions} />
                </span>
                {hidden && <EyeOff size={12} className="goto-column-hidden" />}
                <span className="goto-column-type">{typeOf(column)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
