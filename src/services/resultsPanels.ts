/**
 * Panels that render the results webview, so extension commands (such as
 * the results grid's context menu) can reach the one the user is working in.
 */
import * as vscode from "vscode";

const panels = new Set<vscode.WebviewPanel>();

export function trackResultsPanel(panel: vscode.WebviewPanel): void {
  panels.add(panel);
  panel.onDidDispose(() => panels.delete(panel));
}

/** Post a message to every open results panel. */
export function postToAllResultsPanels(message: unknown): void {
  for (const panel of panels) {
    panel.webview.postMessage(message);
  }
}

/** Settings that change how the results grid and column stats look. */
export const GRID_SETTINGS = [
  "fileViewer.fontSize",
  "fileViewer.cellPaddingVertical",
  "fileViewer.cellPaddingHorizontal",
  "fileViewer.statsDecimals",
  "fileViewer.numberFormat",
  "fileViewer.crossNumericColumns",
] as const;

/**
 * Current grid display settings, read by src/webview/gridSettings.ts.
 * `fontSize` 0 means "use the editor font size".
 */
export function gridSettings(): {
  fontSize: number;
  cellPaddingVertical: number;
  cellPaddingHorizontal: number;
  statsDecimals: number;
  numberFormat: "grouped" | "raw";
  crossNumericColumns: boolean;
} {
  const config = vscode.workspace.getConfiguration("f4dataprqt");
  const num = (key: string, fallback: number) => {
    const v = config.get<number>(key, fallback);
    return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : fallback;
  };
  return {
    fontSize: num("fileViewer.fontSize", 10),
    cellPaddingVertical: num("fileViewer.cellPaddingVertical", 2),
    cellPaddingHorizontal: num("fileViewer.cellPaddingHorizontal", 6),
    statsDecimals: num("fileViewer.statsDecimals", 2),
    numberFormat: config.get<string>("fileViewer.numberFormat") === "raw" ? "raw" : "grouped",
    crossNumericColumns: config.get<boolean>("fileViewer.crossNumericColumns", false) === true,
  };
}

/** Post a message to the focused results panel, if any. */
export function postToActiveResultsPanel(message: unknown): boolean {
  for (const panel of panels) {
    if (panel.active) {
      panel.webview.postMessage(message);
      return true;
    }
  }
  return false;
}

/**
 * Attributes for the results webview's `<body>`:
 * - `data-l10n`: VS Code's translations (read by src/webview/l10n.ts),
 *   empty for English;
 * - `data-grid`: the grid display settings as JSON (read by
 *   src/webview/gridSettings.ts).
 */
export function webviewBodyAttributes(): string {
  const attr = (value: unknown) =>
    JSON.stringify(value)
      .replace(/&/g, "&amp;")
      .replace(/"/g, "&quot;")
      .replace(/</g, "&lt;");
  return `data-l10n="${attr(vscode.l10n.bundle ?? {})}" data-grid="${attr(gridSettings())}"`;
}
