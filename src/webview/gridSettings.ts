/**
 * Display settings of the results grid (`f4dataprqt.fileViewer.fontSize`,
 * `cellPaddingVertical` and `cellPaddingHorizontal`).
 *
 * The extension puts them in the page's `data-grid` attribute as JSON and
 * posts `{ type: 'gridSettings', settings }` when one of them changes.
 */
import { useEffect, useState } from 'react';

export interface GridSettings {
  /** Font size in px; 0 = editor font size (the stylesheet default). */
  fontSize: number;
  /** Space above and below the value in a cell, in px. */
  cellPaddingVertical: number;
  /** Space left and right of the value in a cell, in px. */
  cellPaddingHorizontal: number;
}

export const DEFAULT_GRID_SETTINGS: GridSettings = {
  fontSize: 10,
  cellPaddingVertical: 2,
  cellPaddingHorizontal: 6,
};

function clean(raw: unknown): GridSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof GridSettings, unknown>>;
  const num = (v: unknown, fallback: number) =>
    typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;
  return {
    fontSize: num(r.fontSize, DEFAULT_GRID_SETTINGS.fontSize),
    cellPaddingVertical: num(r.cellPaddingVertical, DEFAULT_GRID_SETTINGS.cellPaddingVertical),
    cellPaddingHorizontal: num(r.cellPaddingHorizontal, DEFAULT_GRID_SETTINGS.cellPaddingHorizontal),
  };
}

function initialSettings(): GridSettings {
  try {
    return clean(JSON.parse(document.body.dataset.grid || '{}'));
  } catch {
    return DEFAULT_GRID_SETTINGS;
  }
}

export function useGridSettings(): GridSettings {
  const [settings, setSettings] = useState(initialSettings);
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const msg = event.data;
      if (msg?.type === 'gridSettings') {
        setSettings(clean(msg.settings));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
  return settings;
}
